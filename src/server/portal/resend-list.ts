import { SEATS_AERO_PROGRAM_IDS } from "../../scrapers/seatsaero/seatsaero-programs.ts";
import { routeKey, type PortalProgram, type PortalRecipe, type PortalRoute, type RecipeCeiling, type SentLogRow } from "./portal-rows.ts";
import { assessDates, type DateAssessment } from "./route-dates.ts";

export type BotSearch = { origin: string; destination: string; createdAt: Date };

export type RecipeProgramCeiling = { program: string; outbound: number | null; return: number | null };

// Every Seats Aero search the team saved for the route, joined the way the
// portal's own search joins them (seats-aero-search, read on 2026-12-05): the
// union of the programs, each with the highest ceiling per direction among the
// recipes that name it, and none if any of them has none. The bot's tab takes a
// single ceiling, so `ceiling` is the one that cuts no program's days: the
// highest, or none when a program has none; `uniform` says whether it is exact.
export type ResendRecipe = {
  // Distinct names: the portal names most recipes after the route, so copies repeat.
  names: string[];
  count: number;
  programs: string[];
  unknownPrograms: string[];
  ceilings: RecipeProgramCeiling[];
  ceiling: number | null;
  uniform: boolean;
  unclear: string[];
  updatedAt: string;
};

// The Smiles value of the route's last alert, the ceiling a queued Smiles
// search uses: the top of the range when the alert showed one.
export type SmilesFromAlert = { kind: "miles"; miles: number } | { kind: "unreadable"; text: string } | null;

export function smilesFromAlert(programs: PortalProgram[]): SmilesFromAlert {
  const smiles = programs.find((program) => program.name.trim().toLowerCase() === "smiles" && program.miles !== "");
  if (!smiles) return null;
  const values = [smiles.miles, smiles.milesMax].filter((value) => value !== "");
  if (smiles.unit.trim().toLowerCase() !== "milhas" || values.some((value) => !/^\d+$/.test(value))) {
    return { kind: "unreadable", text: `${values.join(" a ")} ${smiles.unit}`.trim() };
  }
  return { kind: "miles", miles: Math.max(...values.map(Number)) };
}

export type ResendEntry = {
  origin: string;
  destination: string;
  airline: string;
  cabin: string;
  routeIds: string[];
  lastSentAt: string | null;
  lastPortalSearchAt: string | null;
  lastBotSearchAt: string | null;
  hasDates: boolean;
  roundTrip: boolean;
  dates: DateAssessment;
  programs: PortalProgram[];
  recipe: ResendRecipe | null;
  smiles: SmilesFromAlert;
};

export type ResendList = {
  days: number;
  sentRecently: number;
  stale: ResendEntry[];
  neverSent: ResendEntry[];
  logStartsAt: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function latest(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

const DATES_RANK: Record<DateAssessment["kind"], number> = { ready: 0, check: 1, unreadable: 2, expired: 3, no_dates: 4 };

function higher(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : Math.max(a, b);
}

function recipeFor(routeIds: string[], recipes: PortalRecipe[]): ResendRecipe | null {
  const matching = recipes
    .filter((recipe) => routeIds.includes(recipe.routeId) && recipe.programs.length > 0)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const newest = matching[0];
  if (!newest) return null;

  const unclear = new Set<string>();
  const miles = (ceiling: RecipeCeiling): number | null => {
    if (ceiling.kind === "unclear") unclear.add(ceiling.text);
    return ceiling.kind === "miles" ? ceiling.miles : null;
  };
  const byProgram = new Map<string, { outbound: number | null; return: number | null }>();
  const unknownPrograms = new Set<string>();
  for (const recipe of matching) {
    const general = miles(recipe.ceiling);
    const legs = { outbound: miles(recipe.ceilingOutbound) ?? general, return: miles(recipe.ceilingReturn) ?? general };
    for (const program of recipe.programs) {
      if (!SEATS_AERO_PROGRAM_IDS.includes(program)) {
        unknownPrograms.add(program);
        continue;
      }
      const current = byProgram.get(program);
      byProgram.set(program, current ? { outbound: higher(current.outbound, legs.outbound), return: higher(current.return, legs.return) } : legs);
    }
  }

  const ceilings = [...byProgram].map(([program, legs]) => ({ program, ...legs }));
  const values = ceilings.flatMap((entry) => [entry.outbound, entry.return]);
  return {
    names: [...new Set(matching.map((recipe) => recipe.name))],
    count: matching.length,
    programs: ceilings.map((entry) => entry.program),
    unknownPrograms: [...unknownPrograms],
    ceilings,
    ceiling: values.length > 0 && values.every((value) => value !== null) ? Math.max(...(values as number[])) : null,
    uniform: values.every((value) => value === values[0]),
    unclear: [...unclear],
    updatedAt: newest.updatedAt,
  };
}

function latestBotSearches(searches: BotSearch[]): Map<string, Date> {
  const byPair = new Map<string, Date>();
  for (const search of searches) {
    const pair = `${search.origin}-${search.destination}`;
    const current = byPair.get(pair);
    if (!current || search.createdAt > current) byPair.set(pair, search.createdAt);
  }
  return byPair;
}

// Duplicate portal routes (same airports, airline and cabin) are one entry:
// sending either copy covers both, or the other would look forgotten. The entry
// shows the dates of its most usable copy.
export function buildResendList(
  routes: PortalRoute[],
  log: SentLogRow[],
  botSearches: BotSearch[],
  now: Date,
  days: number,
  recipes: PortalRecipe[],
): ResendList {
  const routeById = new Map(routes.map((route) => [route.id, route]));
  const entries = new Map<string, ResendEntry>();
  for (const route of routes.filter((route) => route.active)) {
    const key = routeKey(route);
    const entry = entries.get(key);
    const dates = assessDates(route.dateTexts, route.lastSearchAt, now);
    if (entry) {
      entry.routeIds.push(route.id);
      entry.lastSentAt = latest(entry.lastSentAt, route.lastSentAt);
      entry.lastPortalSearchAt = latest(entry.lastPortalSearchAt, route.lastSearchAt);
      entry.hasDates ||= route.hasDates;
      entry.roundTrip ||= route.roundTrip;
      if (DATES_RANK[dates.kind] < DATES_RANK[entry.dates.kind]) {
        entry.dates = dates;
        entry.programs = route.programs;
      }
      continue;
    }
    entries.set(key, {
      origin: route.origin,
      destination: route.destination,
      airline: route.airline,
      cabin: route.cabin,
      routeIds: [route.id],
      lastSentAt: route.lastSentAt,
      lastPortalSearchAt: route.lastSearchAt,
      lastBotSearchAt: null,
      hasDates: route.hasDates,
      roundTrip: route.roundTrip,
      dates,
      programs: route.programs,
      recipe: null,
      smiles: null,
    });
  }

  // A send logged against a route counts under the route as it is today; only a
  // send with no route (or a deleted one) falls back to what it looked like then.
  let logStartsAt: string | null = null;
  for (const row of log) {
    if (logStartsAt === null || Date.parse(row.sentAt) < Date.parse(logStartsAt)) logStartsAt = row.sentAt;
    const route = row.routeId ? routeById.get(row.routeId) : undefined;
    const entry = entries.get(routeKey(route ?? row.snapshot));
    if (entry) entry.lastSentAt = latest(entry.lastSentAt, row.sentAt);
  }

  const botByPair = latestBotSearches(botSearches);
  for (const entry of entries.values()) {
    entry.recipe = recipeFor(entry.routeIds, recipes);
    entry.smiles = smilesFromAlert(entry.programs);
    const searches = [botByPair.get(`${entry.origin}-${entry.destination}`), botByPair.get(`${entry.destination}-${entry.origin}`)];
    const newest = searches.filter((date) => date !== undefined).sort((a, b) => b.getTime() - a.getTime())[0];
    entry.lastBotSearchAt = newest ? newest.toISOString() : null;
  }

  const cutoff = now.getTime() - days * DAY_MS;
  const all = [...entries.values()];
  const sent = all.filter((entry) => entry.lastSentAt !== null);
  return {
    days,
    sentRecently: sent.filter((entry) => Date.parse(entry.lastSentAt!) >= cutoff).length,
    stale: sent
      .filter((entry) => Date.parse(entry.lastSentAt!) < cutoff)
      .sort((a, b) => Date.parse(a.lastSentAt!) - Date.parse(b.lastSentAt!)),
    neverSent: all
      .filter((entry) => entry.lastSentAt === null)
      .sort((a, b) => (b.lastPortalSearchAt ? Date.parse(b.lastPortalSearchAt) : 0) - (a.lastPortalSearchAt ? Date.parse(a.lastPortalSearchAt) : 0)),
    logStartsAt,
  };
}
