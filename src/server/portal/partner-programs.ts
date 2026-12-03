import { SEATS_AERO_CARRIERS, SEATS_AERO_PROGRAMS, seatsAeroProgram } from "../../scrapers/seatsaero/seatsaero-programs.ts";
import type { PortalRoute } from "./portal-rows.ts";

// The partners come from the map of which programs find seats on each airline
// that Rony keeps in the portal (CARRIER_TO_SOURCES), already used by the Seats
// Aero tab. A partner can book the airline; it may not see the same seats.
function mappedPrograms(airline: string): string[] {
  const carrier = SEATS_AERO_CARRIERS.find((candidate) => same(candidate.name, airline));
  return carrier ? carrier.programs.map((id) => seatsAeroProgram(id).name) : [];
}

export type PartnerProgramQuery = { airline: string; origin: string; destination: string; cabin: string };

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
  const names = new Set([...counts.keys(), ...partners]);

  const programs = [...names].map((name): PartnerProgram => {
    const value = exact.get(name) ?? reverse.get(name);
    return {
      name,
      unit: value?.unit ?? units.get(name) ?? SEATS_AERO_PROGRAMS.find((program) => program.name === name)?.unit ?? "milhas",
      routesInPortal: counts.get(name) ?? 0,
      thisRoute: value ? { ...value, reversed: !exact.has(name) } : null,
      inPartnerMap: partners.includes(name),
    };
  });
  return programs.sort((a, b) => Number(b.thisRoute != null) - Number(a.thisRoute != null) || b.routesInPortal - a.routesInPortal);
}
