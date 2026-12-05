import { flightInCabins, type FailedDay, type IberiaFlight } from "../../../scrapers/iberia/iberia.scraper.ts";

export type RouteCheckDay = { date: string; flights: number; matching: number; seats: number | null; error?: string };

// What three days of Iberia's own search say about a route the card found on
// another program: whether Iberia sells it at all and shows the same airline's
// flights in the cabin. Only itineraries flown entirely by the airline count:
// Royal Air Maroc to Casablanca plus Qatar is not the Qatar flight of the alert.
export function summarizeRouteCheck(
  dates: string[],
  flights: IberiaFlight[],
  failedDays: FailedDay[],
  carriers: string[],
  cabin: string,
): RouteCheckDay[] {
  return dates.map((date) => {
    const failed = failedDays.find((day) => day.date === date);
    if (failed) return { date, flights: 0, matching: 0, seats: null, error: failed.error };
    const ofDay = flights.filter((flight) => flight.date === date);
    const matching = ofDay.filter(
      (flight) =>
        flight.airlines.split(",").every((code) => carriers.includes(code.trim())) &&
        flightInCabins(flight, [cabin]),
    );
    const seats = matching.map((flight) => flight.seats);
    const itineraries = (list: IberiaFlight[]) => new Set(list.map((flight) => flight.itinerary)).size;
    return { date, flights: itineraries(ofDay), matching: itineraries(matching), seats: seats.length > 0 ? Math.max(...seats) : null };
  });
}
