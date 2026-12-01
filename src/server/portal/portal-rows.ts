import type { DateText } from "./route-dates.ts";

export type PortalProgram = { name: string; unit: string; miles: string };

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
  if (!(name in row)) throw new Error(`${context}: o campo "${name}" não veio do portal.`);
  return row[name];
}

function text(row: Row, name: string, context: string): string {
  const value = field(row, name, context);
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${context}: o campo "${name}" veio vazio ou não é texto (${JSON.stringify(value)}).`);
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
    if (typeof item !== "object" || item === null) throw new Error(`${itemContext}: não é um objeto.`);
    const read = (name: string, numberAllowed = false) => {
      const value = field(item as Row, name, itemContext);
      if (numberAllowed && typeof value === "number") return String(value);
      if (typeof value !== "string") throw new Error(`${itemContext}: o campo "${name}" não é texto (${JSON.stringify(value)}).`);
      return value.trim();
    };
    // Older rows keep "miles" as a number, newer ones as text.
    return { name: read("name"), unit: read("unit"), miles: read("miles", true) };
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
  };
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
  if (sentAt === null) throw new Error(`${context}: o campo "enviado_em" veio vazio.`);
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
