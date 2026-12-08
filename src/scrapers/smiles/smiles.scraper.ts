import "dotenv/config";
import type { Page } from "playwright";
import { ExpiringCache } from "../../core/cache.ts";
import { openChromeSession, type ChromeSession } from "../../core/chrome-session.ts";
import { formatDatesByMonth, RateLimiter, type LabeledSection, type OnLog, type ShouldStop } from "../../core/common.ts";

// Smiles (GOL) award availability in miles, no login. How access works (from
// the recon, scripts/recon-smiles.ts):
// - The API answers 406 to requests from outside the browser, in any
//   environment (prd/green/blue), and even to real Chrome when the URL is
//   opened as a plain navigation.
// - What passes is a `fetch` fired from INSIDE a page on the API's OWN ORIGIN:
//   open `api-air-flightsearch-prd.smiles.com.br/` and call from there, so the
//   request goes out with Chrome's TLS, the cookies the root visit planted and
//   an XHR look instead of a navigation.
// - Calling from www.smiles.com.br does not work: the API is on another
//   subdomain, so the browser enforces CORS and blocks the read.
// - A throwaway profile is enough (no reputation or imported cookies needed).
//
// One response covers up to 7 days: the requested day, flight by flight, plus
// the 3 days before and after in `calendarDayList` (lowest miles only). That
// calendar does NOT always come: on partner-only routes (e.g. GRU→SCL, all
// AMADEUS) it is empty even with dozens of flights, so the sweep must check and
// fall back to day by day.

export type SmilesSession = ChromeSession;

const API_HOST = "https://api-air-flightsearch-prd.smiles.com.br";

// The app's client key, a public app identifier, not an account credential.
//
// `channel` is the header that decides whether the call passes. Measured on
// 2026-09-15, same URL and cookies, back to back:
//
//   channel: APP  → 403, Akamai's HTML block page
//   channel: WEB  → 200, 40 flights and the 6 calendar days
//   no channel    → 200, but 8 flights and an empty calendar
//
// Claiming to be the iOS app from a Chrome request is an easy contradiction to
// spot. WEB is what the site sends and the only value that brings the calendar,
// which the sweep relies on. (A fake iOS user-agent also went away: `fetch`
// ignores that header by spec, so it never left here.)
const API_HEADERS: Record<string, string> = {
  "x-api-key": "aJqPU7xNHl9qN3NVZnPaJ208aPo2Bh2p2ZV844tw",
  channel: "WEB",
  accept: "application/json, text/plain, */*",
  "accept-language": "pt-BR,pt;q=0.9",
};

const SMILES_MIN_INTERVAL_MS = Number(process.env.SMILES_SEARCH_INTERVAL_MS) || 4000;
const SMILES_MAX_INTERVAL_MS = Number(process.env.SMILES_MAX_INTERVAL_MS) || 60_000;
const CLEAN_CALLS_TO_SPEED_UP = 30;

// Going back to full pace as soon as a block lifted got the IP blocked again
// after one or two calls, all evening on 2026-11-18. So every block doubles the
// interval and only a long clean run halves it. The pace belongs to the IP, not
// to the sweep: the return leg starts right after the outbound, into the same
// window.
let smilesInterval = SMILES_MIN_INTERVAL_MS;
let smilesRateLimiter = new RateLimiter(smilesInterval);
let cleanCallsAtThisPace = 0;

function setSmilesInterval(ms: number) {
  smilesInterval = ms;
  smilesRateLimiter = new RateLimiter(ms);
  cleanCallsAtThisPace = 0;
}

function slowDownAfterBlock(onLog: OnLog) {
  setSmilesInterval(Math.min(smilesInterval * 2, SMILES_MAX_INTERVAL_MS));
  onLog(`Smiles: ritmo reduzido para 1 consulta a cada ${formatSeconds(smilesInterval)}.`);
}

function noteCleanCall(onLog: OnLog) {
  if (smilesInterval <= SMILES_MIN_INTERVAL_MS) return;
  if (++cleanCallsAtThisPace < CLEAN_CALLS_TO_SPEED_UP) return;
  setSmilesInterval(Math.max(Math.round(smilesInterval / 2), SMILES_MIN_INTERVAL_MS));
  onLog(`Smiles: ${CLEAN_CALLS_TO_SPEED_UP} consultas sem bloqueio. Ritmo aumentado para 1 consulta a cada ${formatSeconds(smilesInterval)}.`);
}

function formatSeconds(ms: number): string {
  return `${Math.round(ms / 100) / 10} s`;
}

export type SmilesCabin = "economy" | "premium" | "business";

// The response's `cabin` field mapped to our cabin.
const CABIN_BY_CODE: Record<string, SmilesCabin> = {
  ECONOMIC: "economy",
  PREMIUM_ECONOMIC: "premium",
  COMFORT: "premium",
  BUSINESS: "business",
  FIRST_CLASS: "business",
};

export type SmilesRoute = { origin: string; destination: string };

// The period to sweep. Empty means tomorrow to SMILES_SCAN_DAYS days
// ahead, never past the last day on sale. It exists because a whole year rarely
// fits the IP budget: on routes without a calendar each day costs one query,
// and the search would deliver a slice chosen by the bot instead of by whoever asked.
export type SmilesPeriod = { from?: string; until?: string };

export type SmilesFlight = {
  cabin: SmilesCabin;
  stops: number;
  seats: number;
  // SMILES_CLUB fare (Club subscriber), the headline number. Besides being what
  // the agency advertises, it is the fare type `calendarDayList` reports, so the
  // calendar and the detail speak the same currency.
  miles: number;
  // Which fare became `miles`. Almost always SMILES_CLUB; falls back to SMILES
  // when a flight has no Club fare, and is recorded so the number never changes
  // meaning silently.
  fare: "SMILES_CLUB" | "SMILES";
  milesWithoutClub: number | null;
  // Null is REAL absence, not a default: only GOL-operated flights (sourceGDS
  // "G3") carry the fee on this endpoint; partner flights (AMADEUS) come with an
  // empty `g3`. Filling 0 would announce "no fee" for a flight that has one,
  // the mistake that brought the previous project down.
  feeReais: number | null;
  airline: string;
  dataSource: string; // sourceGDS: "G3" (GOL) or the partner's GDS
  // Flight-level detail at the old spreadsheet's (cheap-flights) level; only the sheet uses it.
  detail: SmilesFlightDetail;
};

export type SmilesFlightDetail = {
  departureDate: string; // YYYY-MM-DD
  departureTime: string; // HH:MM
  departureAirport: string;
  arrivalDate: string;
  arrivalTime: string;
  arrivalAirport: string;
  connectingAirports: string; // "BSB" or "BSB, GIG"
  connections: string[] | null;
  durationMinutes: number;
  flightNumbers: string; // "1454, 7462"
  aircraft: string; // "738, 73G"
  serviceClasses: string; // "U, T"
  airlineCode: string; // "G3": the airline that SELLS the itinerary
  rawCabin: string; // ECONOMIC / COMFORT / BUSINESS, as the API sends it
  // Who flies each leg, which differs from the seller: an Air France itinerary
  // can have KLM, GOL or Air Mauritius legs. Null when a leg does not say, so a
  // carrier filter never counts an unknown operator as a match.
  operatingCarriers: SmilesCarrier[] | null;
};

export type SmilesCarrier = { code: string; name: string };

function operatingCarriers(legs: RawLeg[]): SmilesCarrier[] | null {
  const carriers: SmilesCarrier[] = [];
  for (const leg of legs) {
    const { code, name } = leg.operationAirline ?? {};
    if (typeof code !== "string" || code === "" || typeof name !== "string") return null;
    carriers.push({ code, name });
  }
  return carriers.length > 0 ? carriers : null;
}

// Partner flights come without `airportStop`, so the stops are read from the
// legs. A change of airport (lands at JFK, leaves from LGA) lists both. Null
// when the legs do not add up: the connection is unknown, never "direct".
function legConnections(legs: RawLeg[], stops: number): string[] | null {
  if (legs.length !== stops + 1) return null;
  const airports: unknown[] = legs.flatMap((leg, index) => [
    ...(index > 0 ? [leg.departure?.airport?.code] : []),
    ...(index < legs.length - 1 ? [leg.arrival?.airport?.code] : []),
  ]);
  if (!airports.every((code): code is string => typeof code === "string" && code !== "")) return null;
  return [...new Set(airports)];
}

// `miles: null` means the day is on the calendar without a fare, i.e. no
// availability that day. Meaningful absence, not a missing field: treating it as
// an error killed whole sweeps on routes where many calendar days come like this.
export type SmilesCalendarDay = { date: string; miles: number | null };

export type SmilesDayResponse = {
  date: string; // the requested day (YYYY-MM-DD)
  flights: SmilesFlight[];
  // The 3 days before and after with each one's lowest value, in the same
  // response: what makes a year cost ~52 calls instead of 365.
  calendar: SmilesCalendarDay[];
};

// A missing field is a named error, never a silent default: that is exactly how
// the previous (Python) project started announcing "4 seats" for everything.
class SmilesFieldError extends Error {
  constructor(field: string, context: string) {
    super(`Smiles: campo "${field}" ausente na resposta (${context}). Possível mudança no formato da API.`);
  }
}

function requireNumber(value: unknown, field: string, context: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new SmilesFieldError(field, context);
  return value;
}

function requireText(value: unknown, field: string, context: string): string {
  if (typeof value !== "string" || value === "") throw new SmilesFieldError(field, context);
  return value;
}

export async function startSmilesSession(headless = false): Promise<SmilesSession> {
  const session = await openChromeSession(headless, "Smiles");
  await refreshSmilesSession(session.page);
  return session;
}

// Root status at the last session opening. 406 is expected; 403 means the edge
// already denied the whole origin before any search, which separates "this IP
// is blocked" from "the search path is blocked".
let rootStatusOnOpen: number | null = null;

// Plants (or replants) the Akamai cookies by visiting the API root. The root
// answers 406 as a document, and that is fine: what matters is the page sitting
// ON the API's origin (where the fetch can come from) with the visit's cookies.
async function refreshSmilesSession(page: Page): Promise<void> {
  const response = await page.goto(`${API_HOST}/`, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => null);
  rootStatusOnOpen = response?.status() ?? null;
  await page.waitForTimeout(3000);
}

function searchUrl(route: SmilesRoute, date: string, partners: boolean): string {
  const query = new URLSearchParams({
    originAirportCode: route.origin.toUpperCase(),
    destinationAirportCode: route.destination.toUpperCase(),
    departureDate: date,
    adults: "1",
    children: "0",
    infants: "0",
    forceCongener: String(partners),
  });
  return `${API_HOST}/v1/airlines/search?${query}`;
}

type RawFare = { type?: unknown; miles?: unknown; money?: unknown; g3?: { costTax?: unknown } };
type RawPoint = { date?: unknown; airport?: { code?: unknown } };
type RawLeg = {
  operationAirline?: { code?: unknown; name?: unknown };
  flightNumber?: unknown;
  equipment?: unknown;
  classOfService?: unknown;
  departure?: RawPoint;
  arrival?: RawPoint;
};
type RawFlight = {
  cabin?: unknown;
  sourceGDS?: unknown;
  stops?: unknown;
  availableSeats?: unknown;
  airline?: { name?: unknown; code?: unknown };
  fareList?: RawFare[];
  legList?: RawLeg[];
  departure?: RawPoint;
  arrival?: RawPoint;
  airportStop?: unknown;
  duration?: { hours?: unknown; minutes?: unknown };
};
type RawResponse = {
  resultType?: unknown;
  hasCongener?: unknown;
  requestedFlightSegmentList?: {
    flightList?: RawFlight[];
    calendarDayList?: { date?: unknown; miles?: unknown }[];
  }[];
};

// New cabins never fail the search but never slip by either: logged once per process.
const unknownCabins = new Set<string>();

// "2026-10-13T06:00:00" → ["2026-10-13", "06:00"]
function splitDateTime(value: unknown, field: string, context: string): [string, string] {
  const [day = "", rest = ""] = requireText(value, field, context).split("T");
  return [day, rest.slice(0, 5)];
}

function joinLegs(legs: RawLeg[], pick: (leg: RawLeg) => unknown): string {
  return legs
    .map(pick)
    .filter((value) => value !== undefined && value !== null && value !== "")
    .join(", ");
}

function extractDetail(raw: RawFlight, context: string): SmilesFlightDetail {
  const legs = Array.isArray(raw.legList) ? raw.legList : [];
  const connections = legConnections(legs, requireNumber(raw.stops, "stops", context));
  const [departureDate, departureTime] = splitDateTime(raw.departure?.date, "departure.date", context);
  const [arrivalDate, arrivalTime] = splitDateTime(raw.arrival?.date, "arrival.date", context);
  const hours = typeof raw.duration?.hours === "number" ? raw.duration.hours : 0;
  const minutes = typeof raw.duration?.minutes === "number" ? raw.duration.minutes : 0;

  return {
    departureDate,
    departureTime,
    departureAirport: requireText(raw.departure?.airport?.code, "departure.airport.code", context),
    arrivalDate,
    arrivalTime,
    arrivalAirport: requireText(raw.arrival?.airport?.code, "arrival.airport.code", context),
    connectingAirports: connections?.join(", ") ?? "não informado",
    connections,
    durationMinutes: hours * 60 + minutes,
    flightNumbers: joinLegs(legs, (leg) => leg.flightNumber),
    aircraft: joinLegs(legs, (leg) => leg.equipment),
    serviceClasses: joinLegs(legs, (leg) => leg.classOfService),
    airlineCode: typeof raw.airline?.code === "string" ? raw.airline.code : "",
    rawCabin: typeof raw.cabin === "string" ? raw.cabin : "",
    operatingCarriers: operatingCarriers(legs),
  };
}

function extractFlight(raw: RawFlight, date: string, onLog: OnLog): SmilesFlight | null {
  const cabinCode = requireText(raw.cabin, "cabin", `voo em ${date}`);
  const cabin = CABIN_BY_CODE[cabinCode];
  if (!cabin) {
    if (!unknownCabins.has(cabinCode)) {
      unknownCabins.add(cabinCode);
      onLog(`Smiles: cabine "${cabinCode}" não mapeada. Voos dessa cabine excluídos do relatório.`);
    }
    return null;
  }

  const fares = raw.fareList;
  if (!Array.isArray(fares)) throw new SmilesFieldError("fareList", `voo em ${date}`);

  // Only pure-miles fares matter: SMILES_MONEY mixes miles and cash (not
  // comparable with a miles ceiling) and MONEY is cash only.
  const plain = fares.find((fare) => fare.type === "SMILES");
  const club = fares.find((fare) => fare.type === "SMILES_CLUB");
  const chosen = club ?? plain;
  if (!chosen) return null; // no pure-miles fare: not availability for us

  const context = `voo ${cabin} em ${date}`;
  const dataSource = requireText(raw.sourceGDS, "sourceGDS", context);
  const fare = club ? "SMILES_CLUB" : "SMILES";

  const detail = extractDetail(raw, context);
  if (detail.connections === null) {
    onLog(`Smiles: ${context} com trechos que não fecham com as ${String(raw.stops)} conexões; conexão do voo fica como não informada.`);
  }
  return {
    cabin,
    stops: requireNumber(raw.stops, "stops", context),
    seats: requireNumber(raw.availableSeats, "availableSeats", context),
    miles: requireNumber(chosen.miles, `fareList[${fare}].miles`, context),
    fare,
    milesWithoutClub: typeof plain?.miles === "number" ? plain.miles : null,
    feeReais: feeOf(chosen, dataSource, context, onLog),
    airline: requireText(raw.airline?.name, "airline.name", context),
    dataSource,
    detail,
  };
}

// A GOL flight ALWAYS carries the fee; if it ever stops, the format changed and
// that must show up. Partner flights never carry it, which is normal.
let warnedAboutGolFee = false;
// Once per run: repeated on every day of the sweep it would be noise that hides the rest.
let warnedAboutMilesLessCalendar = false;

function warnOnce(onLog: OnLog, message: string) {
  if (warnedAboutMilesLessCalendar) return;
  warnedAboutMilesLessCalendar = true;
  onLog(message);
}

function feeOf(fare: RawFare, dataSource: string, context: string, onLog: OnLog): number | null {
  const raw = fare.g3?.costTax;
  if (typeof raw === "string" && raw !== "") {
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new SmilesFieldError("fareList[SMILES].g3.costTax", context);
    return value;
  }
  if (dataSource === "G3" && !warnedAboutGolFee) {
    warnedAboutGolFee = true;
    onLog(`Smiles: voo da GOL sem g3.costTax (${context}). Possível mudança no formato da API.`);
  }
  return null;
}

// A Smiles block is not one day's failure but the end of the sweep. Its two
// flavors have different causes and waits, so each has its own message;
// `gapSummary` is what goes into the partial report.
export class SmilesBlockedError extends Error {
  readonly gapSummary: string;

  constructor(message: string, gapSummary: string) {
    super(message);
    this.gapSummary = gapSummary;
  }
}

// 406 is NOT an expired cookie. Measured: the block lasts over 20 min and
// replanting cookies does not recover it. It is a per-IP request budget over a
// moving window. Hammering burns more budget, so the sweep waits it out with
// sparse rechecks; this error is what it throws once the wait limit runs out.
export class SmilesBudgetError extends SmilesBlockedError {
  constructor() {
    super(
      "Smiles: IP bloqueado (HTTP 406) além do tempo máximo de espera (SMILES_MAX_BLOCK_WAIT_MS). " +
        "O bloqueio vale para o IP inteiro e expira com o tempo. Resultado parcial com os dias já consultados.",
      "bloqueio por IP do Smiles (HTTP 406) além do tempo máximo de espera",
    );
  }
}

// 403 comes before the API: the edge (Akamai) answers with an "Access Denied"
// HTML page instead of JSON. Unlike 406 there is no measured duration, so the
// message promises no wait time. Same handling as 406: stop at once, since every
// following day would get the same 403 and insisting reinforces the pattern.
export class SmilesAccessDeniedError extends SmilesBlockedError {
  constructor(reference: string | null) {
    super(
      "Smiles: acesso negado pela borda (HTTP 403, página de bloqueio do Akamai). " +
        (rootStatusOnOpen === 403 ? "A raiz da API já respondia 403 na abertura da sessão: bloqueio do IP inteiro. " : "") +
        "Sem tempo de liberação conhecido. Aguarde antes de repetir; se persistir, troque de IP ou reduza o ritmo (SMILES_MAX_DETAILS)." +
        (reference ? ` Referência Akamai: ${reference}.` : ""),
      "acesso negado pela borda do Smiles (HTTP 403); restante do período não consultado",
    );
  }
}

// An error body ready to become a message. A block page is HTML and used to
// land in the log whole, once per day of the sweep: it becomes one short line,
// with the Akamai reference when there is one (the only useful bit for support).
function summarizeBody(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("<")) {
    const reference = akamaiReference(trimmed);
    return reference ? `resposta em HTML, referência ${reference}` : "resposta em HTML em vez de JSON";
  }
  return trimmed.slice(0, 200);
}

function akamaiReference(text: string): string | null {
  const match = text.match(/Reference\s*(?:&#32;)?\s*#([\w.]+)/i);
  return match ? match[1]! : null;
}

// A date past the last day on sale. Not a failure of that day: it is the edge
// of the period, and the sweep stops there without counting it as an error.
export class SmilesOutOfSaleWindowError extends Error {
  readonly date: string;

  constructor(date: string) {
    super(`Smiles: ${date} fora da janela de venda.`);
    this.date = date;
  }
}

// The search backend behind the API answered 503 and Smiles wrapped it in a
// 452. Measured on 2026-10-05: it was not an outage. The `akaalb_*` cookie from
// Akamai's load balancer had pinned the bot's long-lived window to a broken
// origin; a fresh browser got 200 on the same request, and so did the bot once
// that cookie alone was cleared.
export class SmilesUpstreamError extends Error {
  constructor(date: string) {
    super(`Smiles: servidor de busca respondeu 503 em ${date}.`);
  }
}

// A crash inside their search service on one call. Measured on 2026-10-06 over
// ~300 GRU→CUN days: ~10% of calls got it, sometimes 5 days in a row, and the
// same dates answered 200 when asked again later.
export class SmilesTransientError extends Error {
  constructor(date: string, detail: string) {
    super(`Smiles: erro 452 em ${date} após ${TRANSIENT_RETRIES} novas tentativas (${detail}).`);
  }
}

// Still 503 after moving to another origin: every following day would fail the
// same way, so the sweep stops instead of logging each one.
export class SmilesUpstreamDownError extends SmilesBlockedError {
  constructor() {
    super(
      "Smiles: servidor de busca indisponível (HTTP 503), mesmo após troca de servidor. " +
        "Falha do Smiles, não bloqueio do IP. Tente novamente mais tarde.",
      "servidor de busca do Smiles indisponível (HTTP 503); restante do período não consultado",
    );
  }
}

// 452 is their own code with several meanings, and only the body tells them
// apart (fixtures/smiles-452-*.json):
//
//   {"errorMessage":"data não permitida"}                       → date not on sale
//   {"error":"Error: Falha ao obter os dados do aeroporto: XQZ"} → unknown airport code
//   {"error":"AxiosError: Request failed with status code 503"}  → their backend failed
//   {"error":"TypeError: Cannot read properties of undefined (reading 'flightList')"}
//                                                                → their backend, transient
//
// Treating every 452 as an airport error made a GRU→MRU sweep blame the codes
// for dates that simply were not on sale yet.
export function error452(text: string, route: SmilesRoute, date: string): Error {
  let body: { errorMessage?: unknown; error?: unknown } = {};
  try {
    body = JSON.parse(text);
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    return new Error(`Smiles: erro 452 em ${date}. ${summarizeBody(text)}`);
  }

  if (body.errorMessage === "data não permitida") return new SmilesOutOfSaleWindowError(date);
  if (typeof body.error === "string" && body.error.includes("status code 503")) return new SmilesUpstreamError(date);
  if (typeof body.error === "string" && body.error.includes("Cannot read properties of undefined")) {
    return new SmilesTransientError(date, body.error);
  }
  if (typeof body.error === "string" && body.error.includes("Falha ao obter os dados do aeroporto")) {
    return new Error(
      `Smiles: aeroporto não reconhecido em ${route.origin.toUpperCase()} → ${route.destination.toUpperCase()}. ` +
        "Confira os códigos IATA.",
    );
  }
  return new Error(`Smiles: erro 452 em ${date}. ${summarizeBody(text)}`);
}

// A fetch without a deadline once hung for over an hour (2026-10-06) and froze
// the whole sweep with no error. Now a hang becomes a failed day.
const SEARCH_TIMEOUT_MS = Number(process.env.SMILES_SEARCH_TIMEOUT_MS) || 60_000;

// "Failed to fetch" is the browser refusing the call before any answer. On
// 2026-11-25 a sweep ended on three in a row and the next search failed 3 days
// in 0.1 min; no log says why. On Iberia the same symptom was a tab that had
// left the API's origin, so replanting the session is a guess, not a measure.
async function callApi(page: Page, route: SmilesRoute, date: string, partners = false, onLog: OnLog = () => {}) {
  try {
    return await callApiOnce(page, route, date, partners);
  } catch (err) {
    if (!(err instanceof Error) || !/Failed to fetch/.test(err.message)) throw err;
    const tab = page.url().slice(0, 120);
    onLog(`Smiles: consulta de ${date} recusada pelo navegador (aba em ${tab}). Sessão reaberta na origem da API e nova tentativa.`);
    await refreshSmilesSession(page);
    try {
      return await callApiOnce(page, route, date, partners);
    } catch (retryErr) {
      if (!(retryErr instanceof Error) || !/Failed to fetch/.test(retryErr.message)) throw retryErr;
      throw new Error(`Smiles: consulta de ${date} recusada pelo navegador mesmo após reabrir a sessão (aba em ${page.url().slice(0, 120)}).`);
    }
  }
}

async function callApiOnce(page: Page, route: SmilesRoute, date: string, partners: boolean) {
  await smilesRateLimiter.waitTurn();
  const call = page.evaluate(
    async ({ url, headers, timeoutMs }) => {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      return { status: response.status, text: await response.text() };
    },
    { url: searchUrl(route, date, partners), headers: API_HEADERS, timeoutMs: SEARCH_TIMEOUT_MS },
  );
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Smiles: sem resposta em ${Math.round(SEARCH_TIMEOUT_MS / 1000)} s para ${date}.`)),
      SEARCH_TIMEOUT_MS + 10_000,
    );
  });
  try {
    return await Promise.race([call, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// How long one day's response stays valid. Short on purpose: the target is the
// retry after a block, not keeping stale prices. Miles availability changes
// during the day, and an alert with stale data is worse than a missing alert.
const CACHE_TTL_MS = Number(process.env.SMILES_CACHE_MS) || 3 * 60 * 60_000;
const dayCache = new ExpiringCache<SmilesDayResponse>(CACHE_TTL_MS);

// Days of the last sweep that came from the cache. Reset at each sweep so it
// becomes a number in the report instead of staying invisible.
let daysFromCache = 0;

function cacheKey(route: SmilesRoute, date: string): string {
  return `${route.origin.toUpperCase()}-${route.destination.toUpperCase()}-${date}`;
}

export function readSmilesResponse(text: string, date: string, onLog: OnLog = () => {}): SmilesDayResponse | null {
  let body: RawResponse;
  try {
    body = JSON.parse(text) as RawResponse;
  } catch {
    throw new Error(`Smiles: resposta em formato diferente de JSON para ${date}.`);
  }

  const segment = body.requestedFlightSegmentList?.[0];
  // No segment at all means the route has no result that day: a legitimate
  // answer, not an error; the caller returns it empty explicitly.
  if (!segment) return null;

  const flights: SmilesFlight[] = [];
  for (const raw of segment.flightList ?? []) {
    const flight = extractFlight(raw, date, onLog);
    if (flight) flights.push(flight);
  }

  const calendar: SmilesCalendarDay[] = [];
  for (const day of segment.calendarDayList ?? []) {
    // Only the value may be missing (a day without a fare). Present with the
    // wrong type is still an error: that is a changed format, not absence.
    const miles =
      day.miles === undefined || day.miles === null
        ? null
        : requireNumber(day.miles, "calendarDayList[].miles", `calendário de ${date}`);
    calendar.push({ date: requireText(day.date, "calendarDayList[].date", `calendário de ${date}`), miles });
  }

  // A whole calendar without any value is another story: it may be a period
  // without availability, but it is also how a renamed field would look. Warn
  // once instead of carrying on silently.
  if (calendar.length > 0 && calendar.every((day) => day.miles === null)) {
    warnOnce(
      onLog,
      `Smiles: calendário de ${date} sem "miles" em nenhum dia. ` +
        "Pode indicar período sem disponibilidade ou mudança no formato da API.",
    );
  }

  return { date, flights, calendar };
}

// GOL's own answer leaves the partners out even when it says they fly that day:
// GRU-MCO on 2026-12-07 showed Avianca business at 313.9K, while the partner
// call had American at 192.1K. A partner-only route already answers "congener".
export function hasHiddenPartners(text: string, date: string): boolean {
  const body = JSON.parse(text) as RawResponse;
  const resultType = requireText(body.resultType, "resultType", `resposta de ${date}`);
  if (resultType === "congener") return false;
  if (typeof body.hasCongener !== "boolean") throw new SmilesFieldError("hasCongener", `resposta de ${date}`);
  return body.hasCongener;
}

const TRANSIENT_RETRIES = 2;
const TRANSIENT_RETRY_MS = Number(process.env.SMILES_TRANSIENT_RETRY_MS) || 5000;

function isTransient452(result: { status: number; text: string }, route: SmilesRoute, date: string): boolean {
  return result.status === 452 && error452(result.text, route, date) instanceof SmilesTransientError;
}

function isUpstream503(result: { status: number; text: string }, route: SmilesRoute, date: string): boolean {
  return result.status === 452 && error452(result.text, route, date) instanceof SmilesUpstreamError;
}

export async function fetchSmilesDay(
  page: Page,
  route: SmilesRoute,
  date: string,
  onLog: OnLog = () => {},
): Promise<SmilesDayResponse> {
  const cached = dayCache.get(cacheKey(route, date));
  if (cached) {
    daysFromCache++;
    return cached;
  }

  let result = await callApi(page, route, date, false, onLog);
  if (isUpstream503(result, route, date)) {
    onLog(`Smiles: erro 503 em ${date}. Nova tentativa em outro servidor.`);
    await page.context().clearCookies({ name: /^akaalb_/ });
    await refreshSmilesSession(page);
    result = await callApi(page, route, date, false, onLog);
    if (isUpstream503(result, route, date)) throw new SmilesUpstreamDownError();
  }
  for (let attempt = 1; attempt <= TRANSIENT_RETRIES && isTransient452(result, route, date); attempt++) {
    onLog(`Smiles: erro 452 em ${date}. Nova tentativa (${attempt}/${TRANSIENT_RETRIES}).`);
    await new Promise((resolve) => setTimeout(resolve, TRANSIENT_RETRY_MS));
    result = await callApi(page, route, date, false, onLog);
  }

  if (result.status === 406) throw new SmilesBudgetError();
  if (result.status === 403) throw new SmilesAccessDeniedError(akamaiReference(result.text));
  if (result.status === 452) throw error452(result.text, route, date);
  if (result.status !== 200) {
    throw new Error(`Smiles: erro ${result.status} em ${date}. ${summarizeBody(result.text)}`);
  }

  noteCleanCall(onLog);
  const response = readSmilesResponse(result.text, date, onLog) ?? { date, flights: [], calendar: [] };
  if (hasHiddenPartners(result.text, date)) {
    const partners = await callPartners(page, route, date, onLog);
    response.flights.push(...partners);
  }
  dayCache.set(cacheKey(route, date), response);
  return response;
}

async function callPartners(page: Page, route: SmilesRoute, date: string, onLog: OnLog): Promise<SmilesFlight[]> {
  let result = await callApi(page, route, date, true, onLog);
  for (let attempt = 1; attempt <= TRANSIENT_RETRIES && isTransient452(result, route, date); attempt++) {
    onLog(`Smiles: erro 452 nas parceiras em ${date}. Nova tentativa (${attempt}/${TRANSIENT_RETRIES}).`);
    await new Promise((resolve) => setTimeout(resolve, TRANSIENT_RETRY_MS));
    result = await callApi(page, route, date, true, onLog);
  }
  if (result.status === 406) throw new SmilesBudgetError();
  if (result.status === 403) throw new SmilesAccessDeniedError(akamaiReference(result.text));
  if (result.status === 452) throw error452(result.text, route, date);
  if (result.status !== 200) {
    throw new Error(`Smiles: erro ${result.status} nas parceiras em ${date}. ${summarizeBody(result.text)}`);
  }
  noteCleanCall(onLog);
  return readSmilesResponse(result.text, date, onLog)?.flights ?? [];
}

export type SmilesCeilings = {
  economy?: number | null;
  premium?: number | null;
  business?: number | null;
};

export type FailedDay = { date: string; error: string };

export type SmilesYearResult = {
  days: SmilesDayResponse[];
  failedDays: FailedDay[];
  // Days that came from the cache instead of the API: how much IP budget the
  // sweep saved, and a warning that part of the data is not from this hour.
  fromCache: number;
  // What the sweep did NOT cover, in Portuguese, to become a notice on screen.
  // Empty means the period was fully covered.
  gaps: string[];
};

const DAYS_TO_SWEEP = Number(process.env.SMILES_SCAN_DAYS) || 365;
// Safety cap: even when asked for more, the sweep never goes past this. Without
// it a mistyped range would become thousands of queries.
const MAX_PERIOD_DAYS = Number(process.env.SMILES_MAX_PERIOD_DAYS) || 365;
// Smiles sells up to today + 329 days; from day 330 it answers 452 "data não
// permitida" (measured on 2026-09-29). Asking beyond that only spends queries.
const SALE_WINDOW_DAYS = 330;

function daysInPeriod(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

// Turns the requested period into concrete dates, fixing what makes no sense
// instead of failing: a past date becomes tomorrow, an end before the start
// becomes the default, and a range that is too long is cut at the cap and at the sale window.
export function periodBounds(period: SmilesPeriod = {}, now = new Date()): { start: string; end: string } {
  const tomorrow = todayPlus(1, now);
  const defaultEnd = todayPlus(DAYS_TO_SWEEP, now);

  const valid = (date?: string) => (date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null);
  let start = valid(period.from) ?? tomorrow;
  let end = valid(period.until) ?? defaultEnd;

  if (start < tomorrow) start = tomorrow;
  if (end < start) end = defaultEnd < start ? start : defaultEnd;

  const cap = addDays(start, MAX_PERIOD_DAYS);
  if (end > cap) end = cap;

  const lastDayOnSale = todayPlus(SALE_WINDOW_DAYS - 1, now);
  if (start > lastDayOnSale) {
    throw new Error(`Smiles: período começa em ${start}, após o último dia à venda (${lastDayOnSale}).`);
  }
  if (end > lastDayOnSale) end = lastDayOnSale;
  return { start, end };
}

const SAMPLING_STEP_DAYS = 7; // the calendar covers ±3 days
// No cap by default: a 406 now pauses the sweep instead of ending it, so every
// day in the window can be queried. The env var stays as an opt-in cap.
const MAX_DETAILED_DAYS = Number(process.env.SMILES_MAX_DETAILS) || Infinity;
// Measured on 2026-10-06: the 406 is keyed on the IP alone. prd, green, blue, a
// fresh load-balancer cookie and a fresh browser all got it at the same moment,
// so only time recovers it. One call per recheck costs almost nothing.
const BLOCK_RECHECK_MS = Number(process.env.SMILES_BLOCK_RECHECK_MS) || 10 * 60_000;
const MAX_BLOCK_WAIT_MS = Number(process.env.SMILES_MAX_BLOCK_WAIT_MS) || 3 * 60 * 60_000;
const MAX_CONSECUTIVE_FAILURES = 3;

// Calls in flight at once. One: at one call every ~7 s, 372 calls passed in a
// row (2026-10-06); with two in flight (one every ~4 s) the IP got the 406
// after ~150 calls in ~12 min (2026-11-18). Read per sweep so the tests can pin it.
function smilesParallel(): number {
  return Math.max(1, Number(process.env.SMILES_PARALLEL) || 1);
}

// Runs `work` over the items with up to `limit` in flight, in order of start.
// `work` returns false to stop handing out items; an error stops them too and
// is rethrown once the calls already in flight have settled.
async function eachConcurrently<T>(items: T[], limit: number, work: (item: T, index: number) => Promise<boolean>): Promise<number> {
  let next = 0;
  let stopped = false;
  let failure: unknown = null;
  const worker = async () => {
    while (!stopped && next < items.length) {
      const index = next++;
      try {
        if (!(await work(items[index]!, index))) stopped = true;
      } catch (err) {
        if (!stopped) failure = err;
        stopped = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure;
  return items.length - next;
}

function addDays(date: string, days: number): string {
  const result = new Date(`${date}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

// Brazil's date, as the form counts it: in UTC, from 21:00 on the user's
// "tomorrow" is already today and the first day asked for was dropped.
function todayPlus(days: number, now = new Date()): string {
  return addDays(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now), days);
}

class SearchCancelledError extends Error {
  readonly date: string;

  constructor(date: string) {
    super(`Busca cancelada em ${date}.`);
    this.date = date;
  }
}

async function waitUnlessStopped(ms: number, shouldStop: ShouldStop): Promise<number> {
  const started = Date.now();
  while (Date.now() - started < ms && !shouldStop()) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(5000, ms - (Date.now() - started))));
  }
  return Date.now() - started;
}

// The calendar quotes GOL's own fare only: GRU-MCO on 2027-01-23 listed 187K
// while Avianca sold it at 172.6K (measured 2026-12-05). A sample showing a
// partner under the cap where GOL is not proves the calendar hides such days.
function partnerOnlyUnder(day: SmilesDayResponse, cap: number): number | null {
  let gol = Infinity;
  let partner = Infinity;
  for (const flight of day.flights) {
    if (flight.dataSource === "G3") gol = Math.min(gol, flight.miles);
    else partner = Math.min(partner, flight.miles);
  }
  return partner <= cap && gol > cap ? partner : null;
}

// ~8 s per call at the bot's pace (372 calls in 51 min on 2026-10-06), and a
// day costs a second call when GOL's answer hides partners.
const SECONDS_PER_CALL = 8;

export function detailEstimate(days: number): string {
  const minutes = (calls: number) => Math.max(1, Math.round((calls * SECONDS_PER_CALL) / 60));
  const [least, most] = [minutes(days), minutes(days * 2)];
  return `Estimativa sem bloqueio: ${days} a ${days * 2} consultas, ${least === most ? `cerca de ${least}` : `${least} a ${most}`} min.`;
}

function highestCeiling(ceilings: SmilesCeilings): number | null {
  const values = [ceilings.economy, ceilings.premium, ceilings.business].filter(
    (value): value is number => typeof value === "number" && value > 0,
  );
  return values.length > 0 ? Math.max(...values) : null;
}

// The sweep has two stages, for the same reason as LATAM: probe cheaply, detail
// only what matters.
// 1. SAMPLING (~52 calls): one day every 7. Each response brings, for free, the
//    lowest value of the 3 days before and after, so these calls cover the
//    whole year's minimum values.
// 2. DETAIL: only days under the ceiling get their own call, which is what
//    brings cabin and seats (the calendar has neither).
// The calendar reports the SMILES_CLUB fare, the same headline number we use,
// so comparing the ceiling with the calendar compares like with like.
//
// When there is no calendar (partner-only routes), stage 1 covers nothing and
// the sweep falls back to day by day over the whole window.
//
// `guideDates` replaces both stages: only those days are detailed (see smiles-guide.ts).
export async function searchSmilesYear(
  page: Page,
  route: SmilesRoute,
  ceilings: SmilesCeilings,
  onLog: OnLog = () => {},
  onProgress: (fraction: number) => void = () => {},
  shouldStop: ShouldStop = () => false,
  period: SmilesPeriod = {},
  guideDates: string[] | null = null,
): Promise<SmilesYearResult> {
  const { start, end } = periodBounds(period);
  const ceiling = highestCeiling(ceilings);

  daysFromCache = 0;
  const days: SmilesDayResponse[] = [];
  const failedDays: FailedDay[] = [];
  const gaps: string[] = [];
  const fetched = new Set<string>();
  // Lowest known value per day, from the calendar.
  const calendar = new Map<string, number>();
  // First date rejected as off sale; nothing from there on is queried.
  const saleWindow: { rejectedFrom: string | null } = { rejectedFrom: null };
  const withinSaleWindow = (date: string) => saleWindow.rejectedFrom == null || date < saleWindow.rejectedFrom;
  // Per block, not per sweep: a partner route needs several block cycles to
  // cover the window, and a cumulative limit would end it partial for nothing.
  // Measured on the clock: calls in parallel wait out the same block together.
  let blockedSince: number | null = null;
  let consecutiveDayFailures = 0;
  let cancelReported = false;

  const reportCancel = (gap: string) => {
    if (cancelReported) return;
    cancelReported = true;
    onLog("Busca cancelada. Resultado parcial com os dias já consultados.");
    gaps.push(gap);
  };

  const fetchWaitingOutBlocks = async (date: string): Promise<SmilesDayResponse> => {
    for (;;) {
      try {
        const response = await fetchSmilesDay(page, route, date, onLog);
        blockedSince = null;
        return response;
      } catch (err) {
        if (!(err instanceof SmilesBudgetError)) throw err;
        if (blockedSince == null) {
          blockedSince = Date.now();
          slowDownAfterBlock(onLog);
        }
        const blockedMs = Date.now() - blockedSince;
        if (blockedMs >= MAX_BLOCK_WAIT_MS) throw err;
        onLog(
          `Smiles: IP bloqueado (HTTP 406). Nova tentativa de ${date} em ${Math.round(BLOCK_RECHECK_MS / 60000)} min ` +
            `(${Math.round(blockedMs / 60000)} de ${Math.round(MAX_BLOCK_WAIT_MS / 60000)} min de espera máxima).`,
        );
        await waitUnlessStopped(BLOCK_RECHECK_MS, shouldStop);
        if (shouldStop()) throw new SearchCancelledError(date);
      }
    }
  };

  const fetchDay = async (date: string): Promise<SmilesDayResponse | null> => {
    if (fetched.has(date)) return null;
    fetched.add(date);
    try {
      const response = await fetchWaitingOutBlocks(date);
      consecutiveDayFailures = 0;
      days.push(response);
      for (const day of response.calendar) {
        // A day without a fare stays out: it is no candidate, and as zero it
        // would look like the cheapest day of the year.
        if (day.miles === null) continue;
        const current = calendar.get(day.date);
        if (current == null || day.miles < current) calendar.set(day.date, day.miles);
      }
      return response;
    } catch (err) {
      if (err instanceof SmilesBlockedError || err instanceof SearchCancelledError) throw err;
      if (err instanceof SmilesOutOfSaleWindowError) {
        if (withinSaleWindow(date)) saleWindow.rejectedFrom = date;
        return null;
      }
      const message = !(err instanceof Error)
        ? String(err)
        : /Target page, context or browser has been closed/.test(err.message)
          ? "janela do Chrome do bot fechada durante a consulta"
          : err.message;
      failedDays.push({ date, error: message });
      consecutiveDayFailures++;
      onLog(`Falha em ${date}: ${message}`);
      return null;
    }
  };

  // Without the old 25-day cap this loop can run ~280 days, so a systematic
  // error has to stop it the same way it stops the sampling.
  const fetchDays = async (dates: string[], progressFrom = 0.6) => {
    consecutiveDayFailures = 0;
    let done = 0;
    let stopReason: "cancel" | "failures" | null = null;
    const notStarted = await eachConcurrently(dates, smilesParallel(), async (date) => {
      if (shouldStop()) {
        stopReason = "cancel";
        return false;
      }
      if (!withinSaleWindow(date)) return true;
      await fetchDay(date);
      onProgress(progressFrom + (1 - progressFrom) * (++done / dates.length));
      if (consecutiveDayFailures >= MAX_CONSECUTIVE_FAILURES) {
        stopReason = "failures";
        return false;
      }
      return true;
    });
    if (stopReason === "cancel") {
      reportCancel(`busca cancelada; ${notStarted} dia(s) do período não consultados`);
    } else if (stopReason === "failures") {
      onLog(`${consecutiveDayFailures} dias seguidos com falha. Varredura interrompida.`);
      if (notStarted > 0) gaps.push(`varredura interrompida; ${notStarted} dia(s) do período não consultados`);
    }
  };

  // What already came is worth keeping: return a partial result with the gap
  // explained instead of losing a whole sweep to a block at its end.
  const keepWhatCame = (err: unknown) => {
    if (err instanceof SearchCancelledError) {
      reportCancel(`busca cancelada durante a espera do bloqueio do Smiles, em ${err.date}`);
    } else if (err instanceof SmilesBlockedError) {
      onLog(err.message);
      gaps.push(`busca interrompida após ${days.length} dia(s): ${err.gapSummary}`);
    } else {
      throw err;
    }
  };

  if (guideDates) {
    const dates = guideDates.filter((date) => date >= start && date <= end);
    onLog(`Busca guiada ${route.origin.toUpperCase()} → ${route.destination.toUpperCase()}: ${dates.length} dia(s) entre ${start} e ${end}. ${detailEstimate(dates.length)}`);
    try {
      await fetchDays(dates, 0);
    } catch (err) {
      keepWhatCame(err);
    }
    return finishSweep();
  }

  const samples: string[] = [];
  for (let date = start; date <= end; date = addDays(date, SAMPLING_STEP_DAYS)) samples.push(date);
  // The last sample's calendar reaches 3 days ahead: a period ending 4 to 6 days
  // after it (the default 329-day window does) left its last days unseen.
  if (addDays(samples[samples.length - 1]!, 3) < end) samples.push(end);

  onLog(
    `Varredura ${route.origin.toUpperCase()} → ${route.destination.toUpperCase()}: ` +
      `${samples.length} sondagens para ${daysInPeriod(start, end)} dias (${start} a ${end}).`,
  );

  let consecutiveFailures = 0;
  try {
    let sampled = 0;
    let stopReason: "cancel" | "failures" | null = null;
    const notSampled = await eachConcurrently(samples, smilesParallel(), async (sample) => {
      if (shouldStop()) {
        stopReason = "cancel";
        return false;
      }
      // A sample in flight may still land on the far side of a rejection another one found.
      if (!withinSaleWindow(sample)) return false;
      const response = await fetchDay(sample);
      onProgress(0.6 * (++sampled / samples.length));
      if (saleWindow.rejectedFrom) return false;
      if (response) {
        consecutiveFailures = 0;
      } else if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        stopReason = "failures";
        return false;
      }
      return true;
    });
    if (stopReason === "cancel") {
      reportCancel(`busca cancelada; ${notSampled} sondagem(ns) do período não realizadas`);
    } else if (stopReason === "failures") {
      onLog(`${consecutiveFailures} sondagens seguidas com falha. Varredura interrompida.`);
      if (notSampled > 0) gaps.push(`varredura interrompida; ${notSampled} sondagem(ns) do período não realizadas`);
    }

    if (shouldStop()) {
      reportCancel("busca cancelada antes do detalhamento dos dias");
    } else if (days.length === 0) {
      // An empty calendar only means "no calendar" when some probe answered.
      // With none, it is just the failure again, and filling day by day would
      // spend requests on that false evidence.
      onLog("Nenhuma sondagem respondeu. Disponibilidade de calendário desconhecida; varredura encerrada.");
    } else if (calendar.size === 0) {
      // A route without a calendar (usually partner-only): no cheap probe says
      // which days are worth it, so fill the gaps between samples day by day.
      const missing: string[] = [];
      for (let date = start; date <= end; date = addDays(date, 1)) {
        if (!fetched.has(date) && withinSaleWindow(date)) missing.push(date);
      }

      const toFetch = missing.slice(0, MAX_DETAILED_DAYS);
      const cut = missing.length - toFetch.length;
      if (cut > 0) {
        gaps.push(
          `rota sem calendário de 7 dias (uma consulta por dia); ` +
            `${cut} dia(s) do período não verificados (limite de ${MAX_DETAILED_DAYS} por busca)`,
        );
      }
      onLog(`Rota sem calendário. Consulta individual de ${toFetch.length} dia(s) restantes. ${detailEstimate(toFetch.length)}`);
      await fetchDays(toFetch);
    } else {
      for (const day of days) {
        const partner = partnerOnlyUnder(day, ceiling ?? Infinity);
        if (partner == null) continue;
        const value = `${(partner / 1000).toLocaleString("pt-BR")}K`;
        gaps.push(
          ceiling != null
            ? `em ${day.date}, parceira a ${value} dentro do teto e GOL acima dele; o calendário só traz preços da GOL, então dias assim fora das sondagens não foram consultados (use a busca guiada)`
            : `em ${day.date}, só parceiras têm voo (${value}); o calendário só traz preços da GOL, então dias assim fora das sondagens não foram consultados`,
        );
        break;
      }
      const candidates = Array.from(calendar.entries())
        .filter(([date]) => date >= start && date <= end && !fetched.has(date) && withinSaleWindow(date))
        .filter(([, miles]) => ceiling == null || miles <= ceiling)
        .sort((a, b) => a[1] - b[1]); // cheapest first

      const chosen = candidates.slice(0, MAX_DETAILED_DAYS);
      const cut = candidates.length - chosen.length;
      if (cut > 0) {
        // The limit exists, but never silently.
        onLog(`${candidates.length} dia(s) dentro do teto. Detalhamento dos ${chosen.length} mais baratos. ${detailEstimate(chosen.length)}`);
        gaps.push(
          `${cut} dia(s) dentro do teto não detalhados (limite de ${MAX_DETAILED_DAYS} por busca, priorizados os mais baratos)`,
        );
      } else if (chosen.length > 0) {
        onLog(`${chosen.length} dia(s) dentro do teto. Consulta de cabine e assentos. ${detailEstimate(chosen.length)}`);
      }
      await fetchDays(chosen.map(([date]) => date));
    }
  } catch (err) {
    keepWhatCame(err);
  }

  return finishSweep();

  function finishSweep(): SmilesYearResult {
    if (saleWindow.rejectedFrom) {
      onLog(`Smiles: venda até ${addDays(saleWindow.rejectedFrom, -1)}. Varredura encerrada nessa data.`);
      // `end` is already cut at the known window. A rejection before it means the
      // window shrank, and the days in between were never queried.
      if (saleWindow.rejectedFrom < end) {
        gaps.push(
          `datas a partir de ${saleWindow.rejectedFrom} recusadas pelo Smiles como fora da venda, antes do fim esperado ` +
            `(${end}); dias entre as duas datas não consultados`,
        );
      }
    }

    onProgress(1);
    days.sort((a, b) => a.date.localeCompare(b.date));
    if (daysFromCache > 0) {
      onLog(`${daysFromCache} dia(s) obtidos do cache (validade de ${Math.round(CACHE_TTL_MS / 60000)} min).`);
    }
    return { days, failedDays, gaps, fromCache: daysFromCache };
  }
}

const SMILES_CABINS = [
  { field: "economy", label: "Econômica", colorClass: "cabin-economy" },
  { field: "premium", label: "Conforto", colorClass: "cabin-premium" },
  { field: "business", label: "Executiva", colorClass: "cabin-business" },
] as const;

// `carriers`: who flies the flight quoted that day, null when a leg did not say.
// Absent only when the flights came without operators.
// `connections`: where that flight connects, empty when direct, null when its legs did not say; absent in searches saved before it was kept.
export type SmilesSectionDay = { date: string; valueK: number; seats: number; carriers?: SmilesCarrier[] | null; connections?: string[] | null; link?: string };
export type SmilesSection = LabeledSection<SmilesSectionDay> & { emptyReason?: string };

type ReportFlight = { cabin: SmilesCabin; miles: number; seats: number; carriers?: SmilesCarrier[] | null; connections?: string[] | null };

// The site's own one-way search for that day, every cabin.
export function smilesBookingLink(route: SmilesRoute, date: string): string {
  const query = new URLSearchParams({
    adults: "1",
    cabin: "ALL",
    children: "0",
    departureDate: `${Date.parse(`${date}T12:00:00Z`)}`,
    infants: "0",
    tripType: "2",
    originAirport: route.origin,
    destinationAirport: route.destination,
  });
  return `https://www.smiles.com.br/mfe/emissao-passagem/?${query}`;
}

// A guided search details only the days picked for the cabins with a ceiling;
// whatever the other cabins show on those days is a sample, not their availability.
export function searchedSmilesCabins(ceilings: SmilesCeilings, guided: boolean): SmilesCabin[] {
  const all = SMILES_CABINS.map(({ field }) => field);
  return guided ? all.filter((cabin) => ceilings[cabin] != null) : all;
}

export function buildSmilesReport(
  days: { date: string; flights: ReportFlight[] }[],
  ceilings: SmilesCeilings = {},
  route?: SmilesRoute,
  searched: readonly SmilesCabin[] = SMILES_CABINS.map(({ field }) => field),
): SmilesSection[] {
  return SMILES_CABINS.map(({ field, label, colorClass }) => {
    if (!searched.includes(field)) {
      const reason = "Cabine não pesquisada: a busca guiada consulta apenas as cabines com teto.";
      return { label, colorClass, min: null, max: null, days: [], text: reason, emptyReason: reason };
    }
    // The sweep details only the days the calendar puts under the highest
    // ceiling, so a cabin without one is complete only up to that value.
    const sweepCap = ceilings[field] == null ? highestCeiling(ceilings) : null;
    const ceiling = ceilings[field] ?? sweepCap;

    // A day enters a cabin when it has a flight of that cabin under the
    // ceiling. The day's value is the cheapest flight's, and the seats are THAT
    // flight's: the fullest flight's seats next to the cheapest one's price would be a lie.
    const perDay = days
      .map((day) => {
        const flights = day.flights.filter((flight) => flight.cabin === field && (ceiling == null || flight.miles <= ceiling));
        if (flights.length === 0) return null;
        const cheapest = flights.reduce((a, b) => (a.miles <= b.miles ? a : b));
        const quoted: SmilesSectionDay = { date: day.date, valueK: Math.round(cheapest.miles / 10) / 100, seats: cheapest.seats };
        if (cheapest.carriers !== undefined) quoted.carriers = cheapest.carriers;
        if (cheapest.connections !== undefined) quoted.connections = cheapest.connections;
        if (route) quoted.link = smilesBookingLink(route, day.date);
        return quoted;
      })
      .filter((day): day is SmilesSectionDay => day !== null);

    if (perDay.length === 0) {
      if (sweepCap == null) return { label, colorClass, min: null, max: null, days: [], text: "Nenhuma disponibilidade encontrada nesse período." };
      const reason = `Nenhuma disponibilidade até ${(sweepCap / 1000).toLocaleString("pt-BR")}K (maior teto preenchido) nesse período.`;
      return { label, colorClass, min: null, max: null, days: [], text: reason, emptyReason: reason };
    }

    const values = perDay.map((day) => day.valueK);
    const seatsByDate = new Map(perDay.map((day) => [day.date, day.seats]));

    return {
      label,
      colorClass,
      min: Math.min(...values),
      max: Math.max(...values),
      days: perDay,
      text: formatDatesByMonth(
        perDay.map((day) => day.date),
        (date) => {
          const seats = seatsByDate.get(date) ?? 0;
          return seats > 0 ? ` (${seats})` : "";
        },
      ),
    };
  });
}
