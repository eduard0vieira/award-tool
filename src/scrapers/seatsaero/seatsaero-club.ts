import type { OnLog } from "../../core/common.ts";
import { fetchTrips, type Trip } from "./seatsaero-trips.ts";
import { SeatsAeroError, type SeatsAeroCabin, type SeatsAeroDay, type SeatsAeroSession } from "./seatsaero.scraper.ts";

export type ClubCheck = {
  cabin: SeatsAeroCabin;
  carrierCodes: string[] | null;
  connections: boolean;
  maxAgeHours: number;
  maxCalls: number;
  now: Date;
};

export type ClubCheckResult = {
  days: SeatsAeroDay[];
  calls: number;
  quotaRemaining: number | null;
  // Smiles days left out for want of the club price: over the call cap or after a failed call.
  unchecked: number;
  // Smiles days whose detail had no fresh itinerary matching the search.
  noTrip: number;
  failure: string | null;
};

function cheapestClubTrip(trips: Trip[], check: ClubCheck): Trip | null {
  const eligible = trips.filter(
    (trip) =>
      trip.cabin === check.cabin &&
      trip.clubMiles !== null &&
      trip.clubMiles > 0 &&
      (check.connections || trip.stops === 0) &&
      (!check.carrierCodes || trip.carriers.every((code) => check.carrierCodes!.includes(code))) &&
      (check.now.getTime() - Date.parse(trip.updatedAt)) / 3_600_000 <= check.maxAgeHours,
  );
  if (eligible.length === 0) return null;
  const miles = Math.min(...eligible.map((trip) => trip.clubMiles!));
  return eligible.filter((trip) => trip.clubMiles === miles).reduce((best, trip) => (trip.seats > best.seats ? trip : best));
}

// The search answers Smiles without the club discount; the day's detail has the
// club fare, one call of the shared quota per day. Cheapest days go first, so a
// cap leaves out the days least likely to make the alert. A day without its club
// price never shows the other one in its place.
export async function applySmilesClubPrices(
  session: SeatsAeroSession,
  apiKey: string,
  days: SeatsAeroDay[],
  check: ClubCheck,
  onLog: OnLog,
): Promise<ClubCheckResult> {
  const result: ClubCheckResult = { days: [], calls: 0, quotaRemaining: null, unchecked: 0, noTrip: 0, failure: null };
  const stale = (day: SeatsAeroDay) => (check.now.getTime() - Date.parse(day.updatedAt)) / 3_600_000 > check.maxAgeHours;
  const toCheck = days.filter((day) => day.program === "smiles" && !stale(day));
  result.days.push(...days.filter((day) => !toCheck.includes(day)));
  toCheck.sort((a, b) => (a.miles ?? Infinity) - (b.miles ?? Infinity));

  for (const day of toCheck) {
    if (result.failure !== null || result.calls >= check.maxCalls) {
      result.unchecked++;
      continue;
    }
    result.calls++;
    let trips: Trip[];
    try {
      const fetched = await fetchTrips(session, apiKey, day);
      trips = fetched.trips;
      result.quotaRemaining = fetched.quotaRemaining ?? result.quotaRemaining;
    } catch (err) {
      if (!(err instanceof SeatsAeroError)) throw err;
      onLog(`Seats Aero: falha no detalhe da Smiles em ${day.date} (${err.message}). Dias seguintes sem preço do Clube.`);
      result.failure = err.message;
      result.unchecked++;
      continue;
    }
    const trip = cheapestClubTrip(trips, check);
    if (!trip) {
      result.noTrip++;
      continue;
    }
    result.days.push({ ...day, updatedAt: trip.updatedAt, miles: trip.clubMiles, seats: trip.seats > 0 ? trip.seats : null, carriers: [...new Set(trip.carriers)] });
  }

  if (result.calls > 0) {
    onLog(`Seats Aero: ${result.calls} detalhe(s) da Smiles para o preço do Clube${result.quotaRemaining !== null ? `, cota restante ${result.quotaRemaining}` : ""}.`);
  }
  return result;
}
