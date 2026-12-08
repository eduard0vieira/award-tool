import type { DateText } from "./route-dates.ts";

// `milesMax` is the top of the range the alert showed ("134K a 200K"); empty when it showed one value.
export type PortalProgram = { name: string; unit: string; miles: string; milesMax: string };

export type PortalRoute = {
  id: string;
  origin: string;
  destination: string;
  airline: string;
  cabin: string;
  active: boolean;
  lastSentAt: string | null;
  lastSearchAt: string | null;
  hasDates: boolean;
  roundTrip: boolean;
  dateTexts: DateText[];
  programs: PortalProgram[];
  // Empty for a direct-flight route. The portal keeps a direct and a "via CDG"
  // route for the same airline and cabin as two routes.
  connections: string[];
};

export type PortalRouteKey = Pick<PortalRoute, "origin" | "destination" | "airline" | "cabin">;

export type SentLogRow = {
  id: string;
  routeId: string | null;
  snapshot: PortalRouteKey;
  sentAt: string;
};

type Row = Record<string, unknown>;

function field(row: Row, name: string, context: string): unknown {
  if (!(name in row)) throw new Error(`${context}: campo "${name}" ausente no portal.`);
  return row[name];
}

function text(row: Row, name: string, context: string): string {
  const value = field(row, name, context);
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${context}: campo "${name}" vazio ou não textual (${JSON.stringify(value)}).`);
  }
  return value.trim();
}

function optionalText(row: Row, name: string, context: string): string | null {
  const value = field(row, name, context);
  if (value === null) return null;
  if (typeof value !== "string") throw new Error(`${context}: o campo "${name}" não é texto (${JSON.stringify(value)}).`);
  return value;
}

function timestamp(row: Row, name: string, context: string): string | null {
  const value = optionalText(row, name, context);
  if (value !== null && Number.isNaN(Date.parse(value))) {
    throw new Error(`${context}: o campo "${name}" não é uma data (${value}).`);
  }
  return value;
}

function hasText(value: string | null): boolean {
  return value !== null && value.trim() !== "";
}

const DATE_FIELDS = [
  ["datas_ida_text", "outbound"],
  ["datas_ida_text_offpeak", "outbound"],
  ["datas_ida_text_parceira", "outbound"],
  ["datas_volta_text", "inbound"],
  ["datas_volta_text_offpeak", "inbound"],
  ["datas_volta_text_parceira", "inbound"],
] as const;

function readPrograms(row: Row, context: string): PortalProgram[] {
  const value = field(row, "programas", context);
  if (!Array.isArray(value)) throw new Error(`${context}: o campo "programas" não é uma lista (${JSON.stringify(value)}).`);
  return value.map((item, index) => {
    const itemContext = `${context}, programa ${index + 1}`;
    if (typeof item !== "object" || item === null) throw new Error(`${itemContext}: valor não é um objeto.`);
    const read = (name: string, numberAllowed = false) => {
      const value = field(item as Row, name, itemContext);
      if (numberAllowed && typeof value === "number") return String(value);
      if (typeof value !== "string") throw new Error(`${itemContext}: o campo "${name}" não é texto (${JSON.stringify(value)}).`);
      return value.trim();
    };
    // Older rows keep "miles" as a number, newer ones as text, and have no
    // "milesMax"; the portal itself shows a range only when it is filled.
    const hasMax = "milesMax" in (item as Row) && (item as Row).milesMax !== null;
    return { name: read("name"), unit: read("unit"), miles: read("miles", true), milesMax: hasMax ? read("milesMax", true) : "" };
  });
}

export function readPortalRoute(row: Row): PortalRoute {
  const id = text(row, "id", "Trecho do portal");
  const context = `Trecho ${id} do portal`;
  const active = field(row, "active", context);
  // The portal itself reads a null `active` as active (dbToRoute in its supabase.js).
  if (active !== null && typeof active !== "boolean") {
    throw new Error(`${context}: o campo "active" não é verdadeiro/falso (${JSON.stringify(active)}).`);
  }
  const outbound = optionalText(row, "datas_ida_text", context);
  const inbound = optionalText(row, "datas_volta_text", context);
  const dateTexts = DATE_FIELDS.flatMap(([name, leg]) => {
    const text = optionalText(row, name, context);
    return hasText(text) ? [{ field: name, leg, text: text! }] : [];
  });
  return {
    id,
    origin: text(row, "origem_sigla", context).toUpperCase(),
    destination: text(row, "destino_sigla", context).toUpperCase(),
    airline: text(row, "companhia", context),
    cabin: text(row, "classe", context),
    active: active !== false,
    lastSentAt: timestamp(row, "last_sent_at", context),
    lastSearchAt: timestamp(row, "last_search_at", context),
    hasDates: hasText(outbound) || hasText(inbound),
    roundTrip: hasText(inbound),
    dateTexts,
    programs: readPrograms(row, context),
    connections: connectionsOf(optionalText(row, "conexao_via", context) ?? ""),
  };
}

// The portal's own reading of conexao_via (conexoesDe in its conexao.js): "doh, ist" is DOH and IST.
export function connectionsOf(text: string): string[] {
  return [...new Set(text.toUpperCase().split(/[^A-Z]+/).filter((code) => code.length === 3))];
}

export function sameConnections(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((code) => b.includes(code));
}

export function readSentLogRow(row: Row): SentLogRow {
  const id = text(row, "id", "Envio do portal");
  const context = `Envio ${id} do portal`;
  const snapshot = field(row, "rota_snapshot", context);
  if (typeof snapshot !== "object" || snapshot === null) {
    throw new Error(`${context}: o campo "rota_snapshot" não é um objeto.`);
  }
  const snapshotContext = `${context}, rota_snapshot`;
  const sentAt = timestamp(row, "enviado_em", context);
  if (sentAt === null) throw new Error(`${context}: campo "enviado_em" vazio.`);
  return {
    id,
    routeId: optionalText(row, "route_id", context),
    snapshot: {
      origin: text(snapshot as Row, "origemSigla", snapshotContext).toUpperCase(),
      destination: text(snapshot as Row, "destinoSigla", snapshotContext).toUpperCase(),
      airline: text(snapshot as Row, "companhia", snapshotContext),
      cabin: text(snapshot as Row, "classe", snapshotContext),
    },
    sentAt,
  };
}

export function routeKey(route: PortalRouteKey): string {
  return [route.origin, route.destination, route.airline, route.cabin].join("|");
}

export type RecipeCeiling = { kind: "none" } | { kind: "miles"; miles: number } | { kind: "unclear"; text: string };

export type PortalRecipe = {
  id: string;
  name: string;
  routeId: string;
  programs: string[];
  ceiling: RecipeCeiling;
  // Per-direction ceilings, sent by the portal since 2026-11-25; none falls back to `ceiling`.
  ceilingOutbound: RecipeCeiling;
  ceilingReturn: RecipeCeiling;
  updatedAt: string;
};

// A value under 1,000 ("90", "108") is most likely thousands typed short, but
// which it is cannot be told, so it is not applied.
export function recipeCeiling(text: string | null): RecipeCeiling {
  if (text === null || text.trim() === "") return { kind: "none" };
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1000) return { kind: "unclear", text: trimmed };
  return { kind: "miles", miles: Number(trimmed) };
}

export function readPortalRecipe(row: Row): PortalRecipe {
  const id = text(row, "id", "Receita do portal");
  const context = `Receita ${id} do portal`;
  const config = field(row, "config", context);
  if (typeof config !== "object" || config === null) throw new Error(`${context}: o campo "config" não é um objeto.`);
  const configContext = `${context}, config`;
  const programs = field(config as Row, "sources", configContext);
  if (!Array.isArray(programs) || programs.some((program) => typeof program !== "string")) {
    throw new Error(`${configContext}: o campo "sources" não é uma lista de textos (${JSON.stringify(programs)}).`);
  }
  // Absent and empty both mean no ceiling in the portal; only a present value is read.
  const ceilingField = (name: string) => recipeCeiling(name in (config as Row) ? optionalText(config as Row, name, configContext) : null);
  const updatedAt = timestamp(row, "updated_at", context);
  if (updatedAt === null) throw new Error(`${context}: campo "updated_at" vazio.`);
  return {
    id,
    name: text(row, "name", context),
    routeId: text(config as Row, "routeId", configContext),
    programs: programs as string[],
    ceiling: ceilingField("maxMiles"),
    ceilingOutbound: ceilingField("maxMilesIda"),
    ceilingReturn: ceilingField("maxMilesVolta"),
    updatedAt,
  };
}

export type PortalProgramValue = { name: string; miles: string; milesMax: string; unit: string };

// A sent alert's programs written over the route's list, the way the portal
// stores them: a program already there gets the new values and keeps every other
// field (taxas, recomendado...), a new one goes to the end, the rest stay as they are.
export function mergePortalPrograms(current: unknown, incoming: PortalProgramValue[], context: string): Row[] {
  if (!Array.isArray(current)) throw new Error(`${context}: o campo "programas" não é uma lista (${JSON.stringify(current)}).`);
  const merged = current.map((item) => ({ ...(item as Row) }));
  for (const program of incoming) {
    if (!program.miles) continue;
    const key = program.name.trim().toLowerCase();
    const existing = merged.find((item) => typeof item.name === "string" && item.name.trim().toLowerCase() === key);
    const values = { miles: program.miles, milesMax: program.milesMax, unit: program.unit };
    if (existing) Object.assign(existing, values);
    else merged.push({ name: program.name, ...values, taxas: "" });
  }
  return merged;
}

