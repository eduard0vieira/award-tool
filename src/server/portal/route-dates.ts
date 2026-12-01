import { MONTHS_PT } from "../../core/common.ts";

export type ParsedDates = { kind: "dates"; dates: string[] } | { kind: "unreadable"; line: string };

const MONTHS_EN = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTH_LINE = /^([A-Za-zÀ-ſ]{3,})\s*[/-]?\s*(\d{2}|\d{4})\s*:\s*(.+)$/;
const DAY_ENTRY = /^(\d{1,2})(?:\s*\((?:\d+\+?|\?)\))?$/;
const BARE_DAYS = /^\d{1,2}(?:\s+\d{1,2})+$/;

function monthIndex(name: string): number {
  const upper = name.toUpperCase();
  if (upper === "SEPT") return 8;
  if (upper.length !== 3) return -1;
  const pt = MONTHS_PT.findIndex((month) => month.toUpperCase() === upper);
  return pt !== -1 ? pt : MONTHS_EN.indexOf(upper);
}

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

// Accepts what the portal's own parseDates (vcc-alertas-portal, aiParser.js)
// renders: emoji prefixes, "Mar/27", English months, "07 (4+)", "12 (?)". Where the portal
// quietly drops a line it cannot read, this reports it instead: a skipped line
// could be the only future date of the route.
export function parseDateText(text: string): ParsedDates {
  const dates: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^[^A-Za-zÀ-ſ0-9]+/, "").trim();
    if (line === "") continue;
    const match = line.match(MONTH_LINE);
    const month = match ? monthIndex(match[1]!) : -1;
    if (!match || month === -1) return { kind: "unreadable", line };
    const year = match[2]!.length === 2 ? 2000 + Number(match[2]) : Number(match[2]);
    for (const entry of match[3]!.split(",").map((part) => part.trim()).filter(Boolean)) {
      const days = BARE_DAYS.test(entry) ? entry.split(/\s+/) : [entry.match(DAY_ENTRY)?.[1]];
      for (const day of days) {
        const date = day === undefined ? null : isoDate(year, month, Number(day));
        if (date === null) return { kind: "unreadable", line };
        dates.push(date);
      }
    }
  }
  return { kind: "dates", dates };
}

export function saoPauloToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
}

export type DateText = { field: string; leg: "outbound" | "inbound"; text: string };
export type LegCounts = { outbound: number; inbound: number };
export type CheckReason = "never_searched" | "stale_search" | "leg_expired";

export type DateAssessment =
  | { kind: "ready"; future: LegCounts; nextDate: string; searchedAt: string }
  | { kind: "check"; reasons: CheckReason[]; future: LegCounts; nextDate: string; searchedAt: string | null }
  | { kind: "expired"; lastDate: string }
  | { kind: "no_dates" }
  | { kind: "unreadable"; field: string; line: string };

export const FRESH_SEARCH_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

// A date only counts from tomorrow on: a seat leaving today is no use to a
// group alert. "Today" is São Paulo's, or after 21:00 the UTC date has already
// turned and a valid date would flip to past.
export function assessDates(texts: DateText[], lastSearchAt: string | null, now: Date): DateAssessment {
  const byLeg = { outbound: [] as string[], inbound: [] as string[] };
  for (const { field, leg, text } of texts) {
    const parsed = parseDateText(text);
    if (parsed.kind === "unreadable") return { kind: "unreadable", field, line: parsed.line };
    byLeg[leg].push(...parsed.dates);
  }
  const all = [...byLeg.outbound, ...byLeg.inbound].sort();
  if (all.length === 0) return { kind: "no_dates" };

  const today = saoPauloToday(now);
  const future = {
    outbound: byLeg.outbound.filter((date) => date > today).length,
    inbound: byLeg.inbound.filter((date) => date > today).length,
  };
  const nextDate = all.find((date) => date > today);
  if (nextDate === undefined) return { kind: "expired", lastDate: all[all.length - 1]! };

  const reasons: CheckReason[] = [];
  if (lastSearchAt === null) reasons.push("never_searched");
  else if (now.getTime() - Date.parse(lastSearchAt) > FRESH_SEARCH_DAYS * DAY_MS) reasons.push("stale_search");
  const legExpired = (leg: keyof LegCounts) => byLeg[leg].length > 0 && future[leg] === 0;
  if (legExpired("outbound") || legExpired("inbound")) reasons.push("leg_expired");

  if (reasons.length > 0) return { kind: "check", reasons, future, nextDate, searchedAt: lastSearchAt };
  return { kind: "ready", future, nextDate, searchedAt: lastSearchAt! };
}
