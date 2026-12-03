import { SEATS_AERO_CARRIERS, SEATS_AERO_PROGRAMS, seatsAeroProgram } from "../../scrapers/seatsaero/seatsaero-programs.ts";
import type { PortalRoute } from "./portal-rows.ts";

// The partners come from the map of which programs find seats on each airline
// that Rony keeps in the portal (CARRIER_TO_SOURCES), already used by the Seats
// Aero tab. A partner can book the airline; it may not see the same seats.
function mappedPrograms(airline: string): string[] {
  const carrier = SEATS_AERO_CARRIERS.find((candidate) => same(candidate.name, airline));
  return carrier ? carrier.programs.map((id) => seatsAeroProgram(id).name) : [];
}

// `searchedProgram` is the program behind the card's own values, the base of a "same as the search" estimate.
export type PartnerProgramQuery = { airline: string; origin: string; destination: string; cabin: string; searchedProgram?: string | null };

// A value the bot can suggest for a partner without searching it: a measured
// rule or an official fixed chart. It only fills the card's field; whoever
// makes the alert still ticks the program.
export type PartnerEstimate = ({ kind: "same_as_search" } | { kind: "fixed"; miles: number }) & { note: string };

type EstimateRule = {
  program: string;
  unit: string;
  applies: (query: PartnerProgramQuery) => boolean;
  estimate: (query: PartnerProgramQuery) => PartnerEstimate | null;
};

const isQatar = (query: PartnerProgramQuery) => same(query.airline, "Qatar Airways");
const isRoute = (query: PartnerProgramQuery, a: string, b: string) =>
  (same(query.origin, a) && same(query.destination, b)) || (same(query.origin, b) && same(query.destination, a));

// LATAM Pass fixed chart, Brasil ↔ Oriente Médio, in force since 2026-11-23
// (latampass.latam.com/br/pt/regras-de-resgate, read on 2026-12-03).
const LATAM_PASS_BRAZIL_MIDDLE_EAST: Record<string, number> = { "Econômica": 145_800, Executiva: 350_400 };

const ESTIMATE_RULES: EstimateRule[] = [
  {
    // 11 of 11 dates on iberia.com on 2026-12-03 cost the same Avios as the
    // Privilege Club, GRU→DOH direct and GRU→BKK via Doha (docs/recon/qatar.md).
    program: "Iberia Club",
    unit: "Avios",
    applies: (query) => isQatar(query) && query.searchedProgram === "Qatar Privilege Club",
    estimate: () => ({
      kind: "same_as_search",
      note: "estimativa: igual à Qatar em 11 de 11 datas testadas no iberia.com; a Iberia não vende algumas rotas, como GRU → AKL",
    }),
  },
  {
    // Qatar only takes the fixed chart on flights to or from Brazil, which in
    // practice is GRU ⇄ DOH (reported since 2025-08; not on the official page).
    program: "LATAM Pass",
    unit: "milhas",
    applies: (query) => isQatar(query) && isRoute(query, "GRU", "DOH"),
    estimate: (query) => {
      const miles = LATAM_PASS_BRAZIL_MIDDLE_EAST[query.cabin];
      return miles ? { kind: "fixed", miles, note: "tabela fixa oficial do LATAM Pass, Brasil ↔ Oriente Médio; emissão pelo WhatsApp da LATAM" } : null;
    },
  },
];

function estimatesFor(query: PartnerProgramQuery): Map<string, { unit: string; estimate: PartnerEstimate }> {
  const found = new Map<string, { unit: string; estimate: PartnerEstimate }>();
  for (const rule of ESTIMATE_RULES) {
    if (!rule.applies(query)) continue;
    const estimate = rule.estimate(query);
    if (estimate) found.set(rule.program, { unit: rule.unit, estimate });
  }
  return found;
}

export type PartnerProgram = {
  name: string;
  // Avios, milhas or pontos: how the portal writes this program's values.
  unit: string;
  // Portal routes of this airline that list the program: how often the team used it.
  routesInPortal: number;
  // The value the portal has for this exact route and cabin, as typed there.
  thisRoute: { miles: string; unit: string; reversed: boolean } | null;
  // Listed in the portal's partner map for this airline.
  inPartnerMap: boolean;
  estimate: PartnerEstimate | null;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The newest send wins when the portal holds duplicates of a route.
function routeValues(routes: PortalRoute[], query: PartnerProgramQuery, reversed: boolean): Map<string, { miles: string; unit: string }> {
  const [origin, destination] = reversed ? [query.destination, query.origin] : [query.origin, query.destination];
  const matches = routes
    .filter((route) => same(route.origin, origin) && same(route.destination, destination) && same(route.cabin, query.cabin))
    .sort((a, b) => (b.lastSentAt ?? "").localeCompare(a.lastSentAt ?? ""));
  const values = new Map<string, { miles: string; unit: string }>();
  for (const route of matches) {
    for (const program of route.programs) {
      if (program.name && program.miles && !values.has(program.name)) values.set(program.name, { miles: program.miles, unit: program.unit });
    }
  }
  return values;
}

export function partnerPrograms(routes: PortalRoute[], query: PartnerProgramQuery): PartnerProgram[] {
  const airlineRoutes = routes.filter((route) => same(route.airline, query.airline));
  const exact = routeValues(airlineRoutes, query, false);
  const reverse = routeValues(airlineRoutes, query, true);
  const partners = mappedPrograms(query.airline);

  const units = new Map<string, string>();
  for (const route of routes) for (const program of route.programs) if (program.name && program.unit && !units.has(program.name)) units.set(program.name, program.unit);
  const counts = new Map<string, number>();
  for (const route of airlineRoutes) {
    for (const name of new Set(route.programs.map((program) => program.name).filter(Boolean))) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const estimates = estimatesFor(query);
  const names = new Set([...counts.keys(), ...partners, ...estimates.keys()]);

  const programs = [...names].map((name): PartnerProgram => {
    const value = exact.get(name) ?? reverse.get(name);
    return {
      name,
      unit: value?.unit ?? units.get(name) ?? estimates.get(name)?.unit ?? SEATS_AERO_PROGRAMS.find((program) => program.name === name)?.unit ?? "milhas",
      routesInPortal: counts.get(name) ?? 0,
      thisRoute: value ? { ...value, reversed: !exact.has(name) } : null,
      inPartnerMap: partners.includes(name),
      estimate: estimates.get(name)?.estimate ?? null,
    };
  });
  return programs.sort((a, b) => Number(b.thisRoute != null) - Number(a.thisRoute != null) || b.routesInPortal - a.routesInPortal);
}
