import type { OnLog } from "../../core/common.ts";
import {
  failureMessage,
  field,
  quotaOf,
  seatsAeroRateLimiter,
  SeatsAeroError,
  splitCodes,
  typed,
  type Row,
  type SeatsAeroCabin,
  type SeatsAeroDay,
  type SeatsAeroSession,
} from "./seatsaero.scraper.ts";

const TRIPS_URL = "https://seats.aero/partnerapi/trips/";

export type CarrierCheck = {
  cabin: SeatsAeroCabin;
  carrierCodes: string[];
  ceiling: number | null;
  maxAgeHours: number;
  maxCalls: number;
  now: Date;
};

export type CarrierCheckResult = {
  days: SeatsAeroDay[];
  calls: number;
  quotaRemaining: number | null;
  // Days that needed the detail and did not get it: over the call cap or after a failed call.
  unchecked: number;
  // Days whose detail showed no fresh itinerary flown only by the airline.
  noCarrierTrip: number;
  failure: string | null;
};

// `clubMiles` is the Clube Smiles fare, null on other programs. `MileageCost`
// is the fare without the club (docs/CONTEXT.md, "Seats Aero: recon").
export type Trip = { cabin: string; miles: number; clubMiles: number | null; seats: number; stops: number; carriers: string[]; updatedAt: string };

function readClubMiles(row: Row, context: string): number {
  const optional = field(row, "OptionalPrices", context);
  if (typeof optional !== "object" || optional === null) throw new SeatsAeroError(`${context}: campo "OptionalPrices" não é um objeto.`);
  const club = field(optional as Row, "SMILESCLUB", `${context}, OptionalPrices`);
  if (typeof club !== "object" || club === null) throw new SeatsAeroError(`${context}: campo "SMILESCLUB" não é um objeto.`);
  // Never seen true; until it is, its meaning is unknown and the price is not used.
  if (typed<boolean>(club as Row, "Filtered", `${context}, SMILESCLUB`, "boolean")) {
    throw new SeatsAeroError(`${context}: preço do Clube Smiles marcado como "Filtered".`);
  }
  return typed<number>(club as Row, "MileageCost", `${context}, SMILESCLUB`, "number");
}

function readTrip(row: Row, context: string): Trip {
  const source = typed<string>(row, "Source", context, "string");
  return {
    cabin: typed<string>(row, "Cabin", context, "string"),
    miles: typed<number>(row, "MileageCost", context, "number"),
    clubMiles: source === "smiles" ? readClubMiles(row, context) : null,
    seats: typed<number>(row, "RemainingSeats", context, "number"),
    stops: typed<number>(row, "Stops", context, "number"),
    carriers: splitCodes(typed<string>(row, "Carriers", context, "string")),
    updatedAt: typed<string>(row, "UpdatedAt", context, "string"),
  };
}

export async function fetchTrips(session: SeatsAeroSession, apiKey: string, day: SeatsAeroDay): Promise<{ trips: Trip[]; quotaRemaining: number | null }> {
  await seatsAeroRateLimiter.waitTurn();
  const response = await fetch(TRIPS_URL + encodeURIComponent(day.id), {
    headers: { "Partner-Authorization": apiKey, accept: "application/json" },
    signal: session.controller.signal,
  });
  const quotaRemaining = quotaOf(response);
  if (!response.ok) throw await failureMessage(response);
  const body = (await response.json()) as Row;
  const context = `Detalhe do dia ${day.date} no Seats Aero (${day.id})`;
  const data = field(body, "data", context);
  if (!Array.isArray(data)) throw new SeatsAeroError(`${context}: campo "data" não é uma lista.`);
  return { trips: data.map((row, index) => readTrip(row as Row, `${context}, itinerário ${index + 1}`)), quotaRemaining };
}

function cheapestCarrierTrip(trips: Trip[], check: CarrierCheck): Trip | null {
  const eligible = trips.filter(
    (trip) =>
      trip.cabin === check.cabin &&
      trip.miles > 0 &&
      trip.carriers.every((code) => check.carrierCodes.includes(code)) &&
      (check.now.getTime() - Date.parse(trip.updatedAt)) / 3_600_000 <= check.maxAgeHours,
  );
  if (eligible.length === 0) return null;
  const miles = Math.min(...eligible.map((trip) => trip.miles));
  const cheapest = eligible.filter((trip) => trip.miles === miles);
  // Like the search row, which shows the most seats among the cheapest itineraries.
  return cheapest.reduce((best, trip) => (trip.seats > best.seats ? trip : best));
}

// With connections a day's price is its cheapest itinerary, of whichever airline.
// A day flown only by the chosen airline keeps it, and a day without that airline
// is left for the report to drop. A day mixing airlines needs its detail, one
// call of the shared quota each, to price the chosen airline's own itineraries.
export async function checkCarrierPrices(
  session: SeatsAeroSession,
  apiKey: string,
  days: SeatsAeroDay[],
  check: CarrierCheck,
  onLog: OnLog,
): Promise<CarrierCheckResult> {
  const result: CarrierCheckResult = { days: [], calls: 0, quotaRemaining: null, unchecked: 0, noCarrierTrip: 0, failure: null };

  for (const day of days) {
    const ours = day.carriers.filter((code) => check.carrierCodes.includes(code));
    const stale = (check.now.getTime() - Date.parse(day.updatedAt)) / 3_600_000 > check.maxAgeHours;
    // The mixed price is the lowest of any airline, so the chosen one costs at least that much.
    const overCeiling = check.ceiling !== null && day.miles !== null && day.miles > check.ceiling;
    if (stale || ours.length === 0 || ours.length === day.carriers.length || overCeiling) {
      result.days.push(day);
      continue;
    }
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
      onLog(`Seats Aero: falha no detalhe de ${day.program} em ${day.date} (${err.message}). Dias seguintes que dependiam do detalhe não conferidos.`);
      result.failure = err.message;
      result.unchecked++;
      continue;
    }
    const trip = cheapestCarrierTrip(trips, check);
    if (!trip) {
      result.noCarrierTrip++;
      continue;
    }
    result.days.push({
      ...day,
      updatedAt: trip.updatedAt,
      miles: trip.miles,
      seats: trip.seats > 0 ? trip.seats : null,
      carriers: [...new Set(trip.carriers)],
    });
  }

  if (result.calls > 0) {
    onLog(`Seats Aero: ${result.calls} detalhe(s) de dia consultados para separar a companhia${result.quotaRemaining !== null ? `, cota restante ${result.quotaRemaining}` : ""}.`);
  }
  return result;
}
