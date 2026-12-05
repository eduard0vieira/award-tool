import { RateLimiter, type OnLog } from "../../core/common.ts";
import { SEATS_AERO_PROGRAM_IDS } from "./seatsaero-programs.ts";

export type SeatsAeroCabin = "economy" | "premium" | "business" | "first";

const CABIN_KEY: Record<SeatsAeroCabin, string> = { economy: "Y", premium: "W", business: "J", first: "F" };

export type SeatsAeroSession = { controller: AbortController };

export type SeatsAeroQuery = {
  origin: string;
  destination: string;
  cabin: SeatsAeroCabin;
  programs: string[];
  startDate: string; // YYYY-MM-DD
  endDate: string;
  connections?: boolean;
};

// One day of one program with seats in the searched cabin. `miles` and `seats`
// are null when the API says available but gives 0: unknown, not none. With
// connections they are the day's cheapest itinerary, and `carriers` is every
// airline flying any itinerary that day, not the cheapest one's.
export type SeatsAeroDay = {
  id: string;
  date: string;
  program: string;
  updatedAt: string;
  miles: number | null;
  seats: number | null;
  carriers: string[];
};

export type SeatsAeroSearch = { days: SeatsAeroDay[]; calls: number; quotaRemaining: number | null };

const BASE_URL = "https://seats.aero/partnerapi/search";
const PAGE_SIZE = 1000;
// A year of one route rarely passes one page; ten pages would mean the query
// is not what was meant, and every page spends the shared daily quota.
const MAX_PAGES = 10;

const SEATS_AERO_MIN_INTERVAL_MS = Number(process.env.SEATSAERO_SEARCH_INTERVAL_MS) || 1500;
export const seatsAeroRateLimiter = new RateLimiter(SEATS_AERO_MIN_INTERVAL_MS);

export class SeatsAeroError extends Error {
  constructor(
    message: string,
    readonly http?: number,
  ) {
    super(message);
  }
}

export type Row = Record<string, unknown>;

export function field(row: Row, name: string, context: string): unknown {
  if (!(name in row)) throw new SeatsAeroError(`${context}: o campo "${name}" não veio na resposta do Seats Aero.`);
  return row[name];
}

export function typed<T>(row: Row, name: string, context: string, type: "string" | "number" | "boolean"): T {
  const value = field(row, name, context);
  if (typeof value !== type) {
    throw new SeatsAeroError(`${context}: o campo "${name}" deveria ser ${type} e veio ${JSON.stringify(value)}.`);
  }
  return value as T;
}

// Reads only what the searched cabin needs, every field required: a missing one
// is an API change to look at, never a day quietly dropped or priced at zero.
export function readSeatsAeroRow(row: Row, cabin: SeatsAeroCabin, connections = false): SeatsAeroDay | null {
  const context = `Linha ${typeof row.ID === "string" ? row.ID : "?"} do Seats Aero`;
  const key = CABIN_KEY[cabin];
  const id = typed<string>(row, "ID", context, "string");
  const date = typed<string>(row, "Date", context, "string");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new SeatsAeroError(`${context}: a data "${date}" não está no formato AAAA-MM-DD.`);
  const program = typed<string>(row, "Source", context, "string");
  const updatedAt = typed<string>(row, "UpdatedAt", context, "string");
  if (Number.isNaN(Date.parse(updatedAt))) throw new SeatsAeroError(`${context}: UpdatedAt "${updatedAt}" não é uma data.`);

  // The filtered flag drops days the raw fields still price (GRU-MCO business: 301 of 320 days).
  const available = typed<boolean>(row, connections ? `${key}AvailableRaw` : `${key}Available`, context, "boolean");
  const direct = typed<boolean>(row, `${key}Direct`, context, "boolean");
  // Without the "Raw" suffix the any-itinerary cost comes as a string ("96886").
  const fields = connections
    ? { miles: `${key}MileageCostRaw`, seats: `${key}RemainingSeatsRaw`, airlines: `${key}AirlinesRaw` }
    : { miles: `${key}DirectMileageCost`, seats: `${key}DirectRemainingSeats`, airlines: `${key}DirectAirlines` };
  const miles = typed<number>(row, fields.miles, context, "number");
  const seats = typed<number>(row, fields.seats, context, "number");
  const airlines = typed<string>(row, fields.airlines, context, "string");
  if (!available || (!connections && !direct)) return null;

  return {
    id,
    date,
    program,
    updatedAt,
    miles: miles > 0 ? miles : null,
    seats: seats > 0 ? seats : null,
    carriers: splitCodes(airlines),
  };
}

export function splitCodes(list: string): string[] {
  return list
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);
}

export function quotaOf(response: Response): number | null {
  const remaining = response.headers.get("x-ratelimit-remaining");
  return remaining !== null && /^\d+$/.test(remaining) ? Number(remaining) : null;
}

async function errorDetail(response: Response): Promise<string> {
  let body: string;
  try {
    body = await response.text();
  } catch (err) {
    console.warn(`Seats Aero: o corpo da resposta HTTP ${response.status} não pôde ser lido:`, err);
    return "sem detalhe";
  }
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
  } catch (err) {
    console.warn(`Seats Aero: a resposta HTTP ${response.status} não é JSON:`, err);
  }
  return body.slice(0, 200) || "sem detalhe";
}

export async function failureMessage(response: Response): Promise<SeatsAeroError> {
  const detail = await errorDetail(response);
  if (response.status === 401) {
    return new SeatsAeroError("O Seats Aero recusou a chave (HTTP 401). Confira SEATS_AERO_API_KEY no .env.", 401);
  }
  if (response.status === 429) {
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    const when = Number.isFinite(reset) && reset > 0 ? ` Ela renova em ${Math.ceil(reset / 3600)}h.` : "";
    return new SeatsAeroError(`A cota diária do Seats Aero acabou (HTTP 429).${when}`, 429);
  }
  return new SeatsAeroError(`O Seats Aero respondeu HTTP ${response.status}: ${detail}.`, response.status);
}

export type SeatsAeroRows = { rows: Row[]; calls: number; quotaRemaining: number | null };

// Every row of the query, page by page. Without `cabin` the API returns days of
// any cabin, including those only the raw fields mark available, which the
// cabin filter leaves out (GRU-MCO Smiles business: 19 rows with it, 320 without).
export async function fetchSeatsAeroRows(
  session: SeatsAeroSession,
  apiKey: string,
  query: Omit<SeatsAeroQuery, "cabin"> & { cabin?: SeatsAeroCabin },
  onLog: OnLog,
): Promise<SeatsAeroRows> {
  const unknown = query.programs.filter((program) => !SEATS_AERO_PROGRAM_IDS.includes(program));
  if (unknown.length > 0) throw new SeatsAeroError(`Programas que o Seats Aero não atende: ${unknown.join(", ")}.`);
  if (query.programs.length === 0) throw new SeatsAeroError("Escolha pelo menos um programa para buscar no Seats Aero.");

  const rows: Row[] = [];
  let calls = 0;
  let quotaRemaining: number | null = null;
  let cursor: number | null = null;
  let skip = 0;

  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) {
      throw new SeatsAeroError(`O Seats Aero devolveu mais de ${MAX_PAGES} páginas para ${query.origin} → ${query.destination}; a busca parou para não gastar a cota.`);
    }
    const url = new URL(BASE_URL);
    url.searchParams.set("origin_airport", query.origin);
    url.searchParams.set("destination_airport", query.destination);
    if (query.cabin) url.searchParams.set("cabin", query.cabin);
    url.searchParams.set("sources", query.programs.join(","));
    if (!query.connections) url.searchParams.set("only_direct_flights", "true");
    url.searchParams.set("start_date", query.startDate);
    url.searchParams.set("end_date", query.endDate);
    url.searchParams.set("take", String(PAGE_SIZE));
    // The cursor alone returns page one again: it pins the snapshot, skip moves.
    if (cursor !== null) url.searchParams.set("cursor", String(cursor));
    if (skip > 0) url.searchParams.set("skip", String(skip));

    await seatsAeroRateLimiter.waitTurn();
    const response = await fetch(url, {
      headers: { "Partner-Authorization": apiKey, accept: "application/json" },
      signal: session.controller.signal,
    });
    calls++;
    quotaRemaining = quotaOf(response) ?? quotaRemaining;
    if (!response.ok) throw await failureMessage(response);

    const body = (await response.json()) as Row;
    const context = `Página ${page} do Seats Aero (${query.origin} → ${query.destination})`;
    const data = field(body, "data", context);
    if (!Array.isArray(data)) throw new SeatsAeroError(`${context}: o campo "data" não é uma lista.`);
    const hasMore = typed<boolean>(body, "hasMore", context, "boolean");
    const pageCursor = typed<number>(body, "cursor", context, "number");

    rows.push(...(data as Row[]));
    onLog(`Seats Aero ${query.origin} → ${query.destination}: página ${page}, ${data.length} linhas${quotaRemaining !== null ? `, cota restante ${quotaRemaining}` : ""}.`);
    if (!hasMore) break;
    if (data.length === 0) throw new SeatsAeroError(`${context}: disse que havia mais páginas e veio vazia.`);
    cursor ??= pageCursor;
    skip += data.length;
  }

  return { rows, calls, quotaRemaining };
}

export async function searchSeatsAero(
  session: SeatsAeroSession,
  apiKey: string,
  query: SeatsAeroQuery,
  onLog: OnLog,
): Promise<SeatsAeroSearch> {
  const { rows, calls, quotaRemaining } = await fetchSeatsAeroRows(session, apiKey, query, onLog);
  const days: SeatsAeroDay[] = [];
  for (const row of rows) {
    const day = readSeatsAeroRow(row, query.cabin, query.connections);
    if (day) days.push(day);
  }
  return { days, calls, quotaRemaining };
}
