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
  | { kind: "no_itinerary" };

// Day outside the schedule (and, by its wording, any day with nothing to sell).
// Measured on 2027-12-20: HTTP 200, body status "400", data null.
const NO_ITINERARY_CODE = "931";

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
    if (errors.length > 0 && errors.every((error) => error.code === NO_ITINERARY_CODE)) return { kind: "no_itinerary" };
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

function compactDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day}${month}${year}`;
}

type SiteMilesRequest = { headers: Record<string, string>; body: Json };

// The token the site holds before login is anonymous and the WAF refuses miles
// with it, so the headers are taken from the site's own miles search, which only
// goes out signed in. That request answering 200 is the proof of login.
async function openSignedInSearch(page: Page, route: TapRoute, firstDate: string, onLog: OnLog): Promise<SiteMilesRequest> {
  let captured: SiteMilesRequest | null = null;
  let answered: number | null = null;
  const onRequest = (request: Request) => {
    if (!MILES_SEARCH.test(request.url())) return;
    captured = { headers: request.headers(), body: JSON.parse(request.postData() ?? "{}") as Json };
  };
  const onFinished = async (request: Request) => {
    if (MILES_SEARCH.test(request.url())) answered = (await request.response())?.status() ?? 0;
  };
  page.on("request", onRequest);
  page.on("requestfinished", onFinished);
  try {
    const [year, month, day] = firstDate.split("-");
    const link =
      `https://booking.flytap.com/booking/flights/deeplink?market=BR&language=en&origin=${route.origin}` +
      `&destination=${route.destination}&flightType=single&adt=1&chd=0&inf=0&flexibleDates=false&depDate=${day}.${month}.${year}`;
    await page.goto(link, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.locator("#pay-miles").first().waitFor({ state: "attached", timeout: 45_000 });
    await page.waitForTimeout(3000);
    await turnOnPayWithMiles(page, onLog);
    await logInIfAsked(page, onLog);
    const deadline = Date.now() + 60_000;
    while (answered === null && Date.now() < deadline) await page.waitForTimeout(1000);
  } finally {
    page.off("request", onRequest);
    page.off("requestfinished", onFinished);
  }
  if (answered === null || !captured) throw new Error("TAP: o site não fez a busca em milhas depois de ligar Pagar com milhas.");
  if (answered !== 200) throw new Error(`TAP: a busca em milhas do próprio site foi recusada (HTTP ${answered}).`);
  const { headers, body } = captured as SiteMilesRequest;
  if (!headers.authorization) throw new Error("TAP: a busca em milhas do site saiu sem Authorization.");
  return {
    headers: Object.fromEntries(Object.entries(headers).filter(([name]) => /^(authorization|accept|content-type|x-dtpc)$/i.test(name))),
    body,
  };
}

async function fetchMilesDay(page: Page, search: SiteMilesRequest, date: string): Promise<{ status: number; text: string }> {
  const body = { ...search.body, departureDate: [compactDate(date)], returnDate: compactDate(date) };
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
    { headers: search.headers, body, timeout: REQUEST_TIMEOUT_MS },
  );
}

export type FailedTapDay = { date: string; error: string };
export type TapMilesSweep = {
  days: Map<string, TapMilesDay>;
  failedDays: FailedTapDay[];
  refused: string | null;
  stopped: boolean;
};

const looksLikeWafPage = (text: string) => /ACCESS DENIED|blocked by our security/i.test(text);

// One day per call, spaced by the rate limiter. A refusal (HTTP other than 200,
// or the WAF page) ends the sweep: the rest becomes declared failures, never
// "no availability".
export async function sweepTapMiles(
  page: Page,
  route: TapRoute,
  dates: string[],
  onLog: OnLog,
  onProgress: OnProgress,
  shouldStop: ShouldStop,
): Promise<TapMilesSweep> {
  const sweep: TapMilesSweep = { days: new Map(), failedDays: [], refused: null, stopped: false };
  if (dates.length === 0) return sweep;
  const search = await openSignedInSearch(page, route, dates[0]!, onLog);

  for (let index = 0; index < dates.length; index++) {
    const date = dates[index]!;
    if (shouldStop()) {
      sweep.stopped = true;
      onLog("TAP: busca interrompida. Resultado com os dias já consultados.");
      break;
    }
    await tapMilesRateLimiter.waitTurn();
    let answer: { status: number; text: string };
    try {
      answer = await fetchMilesDay(page, search, date);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      onLog(`TAP: ${date} sem resposta (${reason}).`);
      sweep.failedDays.push({ date, error: reason });
      continue;
    }

    if (answer.status !== 200 || looksLikeWafPage(answer.text)) {
      sweep.refused = looksLikeWafPage(answer.text) ? `bloqueio do firewall da TAP (HTTP ${answer.status})` : `HTTP ${answer.status}`;
    }
    if (sweep.refused) {
      onLog(`TAP: consulta de ${date} recusada (${sweep.refused}). Varredura encerrada para não prolongar o bloqueio.`);
      for (const rest of dates.slice(index)) sweep.failedDays.push({ date: rest, error: sweep.refused });
      break;
    }

    try {
      const day = readMilesDay(answer.text, date);
      sweep.days.set(date, day);
      if (day.kind === "ok") {
        const withBusiness = day.itineraries.filter((itinerary) => itinerary.business).length;
        onLog(`TAP: ${date}: ${day.itineraries.length} itinerário(s), ${withBusiness} com Executiva.`);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      onLog(reason);
      sweep.failedDays.push({ date, error: reason });
      if (error instanceof TapMilesFormatError) {
        for (const rest of dates.slice(index + 1)) sweep.failedDays.push({ date: rest, error: "não consultado após resposta em formato inesperado" });
        break;
      }
    }
    onProgress((index + 1) / dates.length);
  }
  return sweep;
}
