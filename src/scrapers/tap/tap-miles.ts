import type { Page, Request } from "playwright";
import {
  formatDatesByMonth,
  RateLimiter,
  type FormattedDay,
  type OnLog,
  type OnProgress,
  type ReportSection,
  type ShouldStop,
} from "../../core/common.ts";
import { logInIfAsked, turnOnPayWithMiles } from "./tap-login.ts";
import { tapBookingLink, type TapRoute } from "./tap.scraper.ts";

export class TapMilesFormatError extends Error {}

export type TapMilesFare = { points: number; taxUsd: number; seats: number };
export type TapMilesLeg = { from: string; to: string; flight: string; operator: string; departure: string; arrival: string };
export type TapMilesItinerary = {
  legs: TapMilesLeg[];
  stops: number;
  durationMinutes: number;
  economy: TapMilesFare | null;
  business: TapMilesFare | null;
};
export type TapMilesDay =
  | { kind: "ok"; itineraries: TapMilesItinerary[]; mixedCabinOffers: number }
  | { kind: "no_availability"; code: NoAvailabilityCode };

// HTTP 200 with body status "400", measured: 931 is a day outside the schedule,
// 977 flights with no seat left, 866 flights with no miles fare.
const NO_AVAILABILITY_CODES = ["931", "977", "866"] as const;
export type NoAvailabilityCode = (typeof NO_AVAILABILITY_CODES)[number];
const isNoAvailabilityCode = (code: string): code is NoAvailabilityCode => (NO_AVAILABILITY_CODES as readonly string[]).includes(code);

type Json = Record<string, unknown>;

function field<T>(object: Json, name: string, type: "string" | "number" | "array" | "object", context: string): T {
  const value = object[name];
  const ok =
    type === "array" ? Array.isArray(value) : type === "object" ? typeof value === "object" && value !== null : typeof value === type;
  if (!ok) throw new TapMilesFormatError(`TAP: campo '${name}' ausente ou inválido em ${context}.`);
  return value as T;
}

function cabinOf(legCabins: string[]): "economy" | "business" | "mixed" {
  if (legCabins.every((cabin) => cabin === "Economy")) return "economy";
  if (legCabins.every((cabin) => cabin === "Executive")) return "business";
  return "mixed";
}

export function readMilesDay(text: string, date: string): TapMilesDay {
  let body: Json;
  try {
    body = JSON.parse(text) as Json;
  } catch {
    throw new TapMilesFormatError(`TAP: resposta de ${date} não é JSON.`);
  }
  const status = field<string>(body, "status", "string", `resposta de ${date}`);
  const errors = field<Json[]>(body, "errors", "array", `resposta de ${date}`);
  if (status !== "200") {
    const codes = errors.map((error) => String(error.code));
    if (codes.length > 0 && codes.every(isNoAvailabilityCode)) return { kind: "no_availability", code: codes[0] as NoAvailabilityCode };
    throw new Error(`TAP: busca de ${date} recusada (status ${status}: ${JSON.stringify(errors).slice(0, 200)}).`);
  }
  if (errors.length > 0) throw new Error(`TAP: busca de ${date} com erros: ${JSON.stringify(errors).slice(0, 200)}.`);

  const data = field<Json>(body, "data", "object", `resposta de ${date}`);
  const outbound = field<Json[]>(data, "listOutbound", "array", `data de ${date}`);
  const offers = field<Json[]>(field<Json>(data, "offers", "object", `data de ${date}`), "listOffers", "array", `ofertas de ${date}`);

  const fares = new Map<number, { economy: TapMilesFare | null; business: TapMilesFare | null }>();
  let mixedCabinOffers = 0;
  for (const offer of offers) {
    const id = field<number>(offer, "idOffer", "number", `oferta de ${date}`);
    const context = `oferta ${id} de ${date}`;
    const legCabins = field<string[]>(field<Json>(offer, "outbound", "object", context), "cabin", "array", context);
    const cabin = cabinOf(legCabins);
    if (cabin === "mixed") {
      mixedCabinOffers++;
      continue;
    }
    const points = field<number>(field<Json>(offer, "totalPoints", "object", context), "price", "number", context);
    const price = field<Json>(offer, "totalPrice", "object", context);
    const taxUsd = field<number>(price, "tax", "number", context) + field<number>(price, "obFee", "number", context);
    for (const group of field<Json[]>(offer, "groupFlights", "array", context)) {
      const itinerary = field<number>(group, "idOutBound", "number", context);
      const seats = field<number>(group, "seatOutBound", "number", `${context}, itinerário ${itinerary}`);
      const current = fares.get(itinerary) ?? { economy: null, business: null };
      const best = current[cabin];
      if (!best || points < best.points || (points === best.points && seats > best.seats)) current[cabin] = { points, taxUsd, seats };
      fares.set(itinerary, current);
    }
  }

  const itineraries = outbound.map((flight): TapMilesItinerary => {
    const id = field<number>(flight, "idFlight", "number", `itinerário de ${date}`);
    const context = `itinerário ${id} de ${date}`;
    const legs = field<Json[]>(flight, "listSegment", "array", context).map((segment) => ({
      from: field<string>(segment, "departureAirport", "string", context),
      to: field<string>(segment, "arrivalAirport", "string", context),
      flight: `${field<string>(segment, "carrier", "string", context)}${field<string>(segment, "flightNumber", "string", context)}`,
      operator: field<string>(segment, "operationCarrier", "string", context),
      departure: field<string>(segment, "departureDate", "string", context).slice(0, 16),
      arrival: field<string>(segment, "arrivalDate", "string", context).slice(0, 16),
    }));
    const offered = fares.get(id) ?? { economy: null, business: null };
    return {
      legs,
      stops: field<number>(flight, "numberOfStops", "number", context),
      durationMinutes: field<number>(flight, "duration", "number", context),
      ...offered,
    };
  });
  return { kind: "ok", itineraries, mixedCabinOffers };
}

export type TapMilesFilters = { maxStops?: number | null };
export type TapMilesCeilings = { businessK: number; economyK: number };
export type TapMilesReport = { business: ReportSection & { days: (FormattedDay & { seats: number })[] }; economy: ReportSection & { days: (FormattedDay & { seats: number })[] } };

const NOTHING_FOUND = "Nenhuma disponibilidade encontrada nesse período.";

function cabinSection(
  days: Map<string, TapMilesDay>,
  cabin: "economy" | "business",
  ceilingK: number,
  filters: TapMilesFilters,
  route: TapRoute,
): TapMilesReport["business"] {
  const found: (FormattedDay & { seats: number })[] = [];
  for (const [date, day] of days) {
    if (day.kind !== "ok") continue;
    const fares = day.itineraries
      .filter((itinerary) => filters.maxStops == null || itinerary.stops <= filters.maxStops)
      .map((itinerary) => itinerary[cabin])
      .filter((fare): fare is TapMilesFare => fare !== null && fare.points / 1000 <= ceilingK);
    if (fares.length === 0) continue;
    const cheapest = Math.min(...fares.map((fare) => fare.points));
    const seats = Math.max(...fares.filter((fare) => fare.points === cheapest).map((fare) => fare.seats));
    found.push({ date, valueK: cheapest / 1000, seats, link: tapBookingLink(route, date) });
  }
  found.sort((a, b) => a.date.localeCompare(b.date));
  if (found.length === 0) return { min: null, max: null, days: [], text: NOTHING_FOUND };
  const seatsByDate = new Map(found.map((day) => [day.date, day.seats]));
  const values = found.map((day) => day.valueK);
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    days: found,
    text: formatDatesByMonth(
      found.map((day) => day.date),
      (date) => ` (${seatsByDate.get(date)})`,
    ),
  };
}

export function buildTapMilesReport(
  days: Map<string, TapMilesDay>,
  ceilings: TapMilesCeilings,
  filters: TapMilesFilters,
  route: TapRoute,
): TapMilesReport {
  return {
    business: cabinSection(days, "business", ceilings.businessK, filters, route),
    economy: cabinSection(days, "economy", ceilings.economyK, filters, route),
  };
}

const TAP_MILES_INTERVAL_MS = Number(process.env.TAP_MILES_INTERVAL_MS) || 5000;
export const tapMilesRateLimiter = new RateLimiter(TAP_MILES_INTERVAL_MS);
const REQUEST_TIMEOUT_MS = 45_000;
const MILES_SEARCH = /\/bfm\/rest\/booking\/availability\/search\?payWithMiles=true/;
const looksLikeWafPage = (text: string) => /ACCESS DENIED|blocked by our security/i.test(text);
// The same error this many days in a row is the search being wrong, not the days.
const looksLikeCaptcha = (text: string) => text.includes("captcha-delivery.com");
const REPEATED_ERROR_LIMIT = 3;

function refusalOf(answer: DayAnswer): string {
  if (looksLikeCaptcha(answer.text)) return `captcha anti-robô da TAP (HTTP ${answer.status})`;
  if (looksLikeWafPage(answer.text)) return `bloqueio do firewall da TAP (HTTP ${answer.status})`;
  return `HTTP ${answer.status}`;
}

function compactDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day}${month}${year}`;
}

// The exact body the site sends for a signed-in miles search (2026-12-06). The
// site has also sent one with market BR, which TAP rejects day after day with
// 41101 "Invalid FlightSearch data", so the body is built here, not copied.
export function milesSearchBody(route: TapRoute, date: string) {
  const day = compactDate(date);
  return {
    adt: 1,
    airlineId: "TP",
    c14: 0,
    cabinClass: "E",
    chd: 0,
    departureDate: [day],
    destination: [route.destination],
    inf: 0,
    language: "en",
    market: "US",
    origin: [route.origin],
    passengers: { ADT: 1, YTH: 0, CHD: 0, INF: 0 },
    returnDate: day,
    tripType: "O",
    validTripType: true,
    payWithMiles: true,
    starAlliance: false,
    yth: 0,
  };
}

const CAPTCHA_WAIT_MS = Number(process.env.TAP_CAPTCHA_WAIT_MS) || 5 * 60_000;

const showsCaptcha = (page: Page) => page.frames().some((frame) => frame.url().includes("captcha-delivery.com"));

const payMilesAttached = (page: Page, timeout: number) =>
  page
    .locator("#pay-miles")
    .first()
    .waitFor({ state: "attached", timeout })
    .then(() => true)
    .catch(() => false);

// Once flagged, the anti-bot puts its captcha on the page itself; it is left to
// a person in the bot window, never answered by the bot.
async function waitForCaptchaSolved(page: Page, onLog: OnLog) {
  onLog(`TAP: o anti-robô pediu captcha na janela do bot. Esperando alguém resolver (até ${Math.round(CAPTCHA_WAIT_MS / 60_000)} min).`);
  const deadline = Date.now() + CAPTCHA_WAIT_MS;
  while (Date.now() < deadline) {
    if (await payMilesAttached(page, 5000)) {
      onLog("TAP: captcha resolvido.");
      return;
    }
  }
  throw new Error("TAP: captcha anti-robô na página não resolvido a tempo; a conta precisa descansar ou alguém resolver na janela do bot.");
}

// The results page of some days never finishes loading (GRU→FCO on 2027-01-02,
// signed in, 2026-12-06), so another day is tried: any day gives the token.
async function openResultsPage(page: Page, route: TapRoute, pageDates: string[], onLog: OnLog) {
  for (const date of pageDates) {
    const [year, month, day] = date.split("-");
    const link =
      `https://booking.flytap.com/booking/flights/deeplink?market=BR&language=en&origin=${route.origin}` +
      `&destination=${route.destination}&flightType=single&adt=1&chd=0&inf=0&flexibleDates=false&depDate=${day}.${month}.${year}`;
    await page.goto(link, { waitUntil: "domcontentloaded", timeout: 90_000 });
    const loaded = await payMilesAttached(page, 45_000);
    if (loaded) {
      await page.waitForTimeout(3000);
      return;
    }
    if (showsCaptcha(page)) {
      await waitForCaptchaSolved(page, onLog);
      await page.waitForTimeout(3000);
      return;
    }
    onLog(`TAP: página de resultados de ${date} não carregou em 45 s.`);
  }
  throw new Error(`TAP: página de resultados não carregou (${pageDates.join(", ")}).`);
}

// The token the site holds before login is anonymous and the WAF refuses miles
// with it, so the headers are taken from the site's own miles search, which only
// goes out signed in. That search answering JSON is the proof of login.
async function signedInHeaders(page: Page, route: TapRoute, pageDates: string[], onLog: OnLog): Promise<Record<string, string>> {
  let headers: Record<string, string> | null = null;
  let answer: { status: number; text: string } | null = null;
  const onRequest = (request: Request) => {
    if (MILES_SEARCH.test(request.url())) headers = request.headers();
  };
  const onFinished = async (request: Request) => {
    if (!MILES_SEARCH.test(request.url())) return;
    const response = await request.response();
    answer = { status: response?.status() ?? 0, text: (await response?.text().catch(() => "")) ?? "" };
  };
  page.on("request", onRequest);
  page.on("requestfinished", onFinished);
  try {
    await openResultsPage(page, route, pageDates, onLog);
    await turnOnPayWithMiles(page, onLog);
    await logInIfAsked(page, onLog);
    const deadline = Date.now() + 60_000;
    while (answer === null && Date.now() < deadline) await page.waitForTimeout(1000);
  } finally {
    page.off("request", onRequest);
    page.off("requestfinished", onFinished);
  }
  const siteAnswer = answer as { status: number; text: string } | null;
  if (!siteAnswer || !headers) throw new Error("TAP: o site não fez a busca em milhas depois de ligar Pagar com milhas.");
  if (siteAnswer.status !== 200 || looksLikeWafPage(siteAnswer.text)) {
    throw new Error(`TAP: a busca em milhas do próprio site foi recusada (HTTP ${siteAnswer.status}); login não confirmado.`);
  }
  const captured = headers as Record<string, string>;
  if (!captured.authorization) throw new Error("TAP: a busca em milhas do site saiu sem Authorization.");
  return Object.fromEntries(Object.entries(captured).filter(([name]) => /^(authorization|accept|content-type|x-dtpc)$/i.test(name)));
}

async function fetchMilesDay(page: Page, headers: Record<string, string>, route: TapRoute, date: string): Promise<{ status: number; text: string }> {
  return page.evaluate(
    async ({ headers, body, timeout }) => {
      const response = await fetch("/bfm/rest/booking/availability/search?payWithMiles=true&starAlliance=false", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      return { status: response.status, text: await response.text() };
    },
    { headers, body: milesSearchBody(route, date), timeout: REQUEST_TIMEOUT_MS },
  );
}

export type FailedTapDay = { date: string; error: string };
export type TapMilesSweep = {
  days: Map<string, TapMilesDay>;
  failedDays: FailedTapDay[];
  refused: string | null;
  stopped: boolean;
};

type DayAnswer = { status: number; text: string };
export type TapMilesSweepDeps = {
  openSearch: () => Promise<Record<string, string>>;
  fetchDay: (headers: Record<string, string>, date: string) => Promise<DayAnswer>;
  waitTurn: () => Promise<void>;
};

function laterDate(date: string, days: number): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

export function sweepTapMiles(
  page: Page,
  route: TapRoute,
  dates: string[],
  onLog: OnLog,
  onProgress: OnProgress,
  shouldStop: ShouldStop,
): Promise<TapMilesSweep> {
  const pageDates = dates.length > 0 ? [dates[0]!, laterDate(dates[0]!, 60)] : [];
  return runTapMilesSweep(
    {
      openSearch: () => signedInHeaders(page, route, pageDates, onLog),
      fetchDay: (headers, date) => fetchMilesDay(page, headers, route, date),
      waitTurn: () => tapMilesRateLimiter.waitTurn(),
    },
    dates,
    onLog,
    onProgress,
    shouldStop,
  );
}

// One day per call, spaced by the rate limiter. A refusal (HTTP other than 200,
// the WAF page or the DataDome captcha) ends the sweep: the rest becomes
// declared failures, never "no availability". The 401 seen mid-sweep is the
// captcha, not the token: the token lasts 300 min and a new page does not help.
export async function runTapMilesSweep(
  deps: TapMilesSweepDeps,
  dates: string[],
  onLog: OnLog,
  onProgress: OnProgress,
  shouldStop: ShouldStop,
): Promise<TapMilesSweep> {
  const sweep: TapMilesSweep = { days: new Map(), failedDays: [], refused: null, stopped: false };
  if (dates.length === 0) return sweep;
  const headers = await deps.openSearch();
  let lastError = "";
  let repeated = 0;

  // Records a failed day; true when the sweep must end there.
  const fail = (index: number, error: unknown): boolean => {
    const date = dates[index]!;
    const reason = error instanceof Error ? error.message : String(error);
    onLog(`TAP: ${date} sem resultado (${reason}).`);
    sweep.failedDays.push({ date, error: reason });
    const withoutDates = reason.replace(/\d{4}-\d{2}-\d{2}/g, "");
    repeated = withoutDates === lastError ? repeated + 1 : 1;
    lastError = withoutDates;
    const stopReason =
      error instanceof TapMilesFormatError
        ? "não consultado após resposta em formato inesperado"
        : repeated >= REPEATED_ERROR_LIMIT
          ? `não consultado após ${REPEATED_ERROR_LIMIT} dias seguidos com o mesmo erro`
          : null;
    if (!stopReason) return false;
    onLog(`TAP: varredura encerrada (${stopReason}).`);
    for (const rest of dates.slice(index + 1)) sweep.failedDays.push({ date: rest, error: stopReason });
    return true;
  };

  for (let index = 0; index < dates.length; index++) {
    const date = dates[index]!;
    if (shouldStop()) {
      sweep.stopped = true;
      onLog("TAP: busca interrompida. Resultado com os dias já consultados.");
      break;
    }
    await deps.waitTurn();
    let answer: DayAnswer;
    try {
      answer = await deps.fetchDay(headers, date);
    } catch (error) {
      if (fail(index, error)) break;
      continue;
    }

    if (answer.status !== 200 || looksLikeWafPage(answer.text)) {
      sweep.refused = refusalOf(answer);
      onLog(`TAP: consulta de ${date} recusada (${sweep.refused}). Varredura encerrada para não prolongar o bloqueio.`);
      for (const rest of dates.slice(index)) sweep.failedDays.push({ date: rest, error: sweep.refused });
      break;
    }

    try {
      const day = readMilesDay(answer.text, date);
      sweep.days.set(date, day);
      repeated = 0;
      lastError = "";
      if (day.kind === "ok") {
        const withBusiness = day.itineraries.filter((itinerary) => itinerary.business).length;
        onLog(`TAP: ${date}: ${day.itineraries.length} itinerário(s), ${withBusiness} com Executiva.`);
      }
    } catch (error) {
      if (fail(index, error)) break;
    }
    onProgress((index + 1) / dates.length);
  }
  return sweep;
}
