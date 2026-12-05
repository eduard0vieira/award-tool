import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { buildIberiaReport, filterFlights, iberiaBookingLink, readFlights, readIberiaCalendar } from "./iberia.scraper.ts";

const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");
const route = { origin: "GRU", destination: "MAD", passengers: 1 };

describe("Iberia calendar parser", () => {
  test("keeps only the days that carry avios and the last day covered", () => {
    const { days, lastDate, locked } = readIberiaCalendar(fixture("iberia-monthly-0.json"), "2026-09-22");
    assert.equal(days.length, 93);
    assert.deepEqual(days[0], { date: "2026-10-18", avios: 28150 });
    assert.equal(lastDate, "2027-03-31");
    assert.equal(locked, 0);
  });

  test("a day without its date or with avios of another type is an error", () => {
    const withDay = (change: (day: Record<string, unknown>) => void) => {
      const body = JSON.parse(fixture("iberia-monthly-0.json")) as { outbound: { availabilityCalendar: Record<string, unknown>[] } };
      change(body.outbound.availabilityCalendar.find((day) => "avios" in day)!);
      return JSON.stringify(body);
    };
    assert.throws(() => readIberiaCalendar(withDay((day) => delete day.date), "2026-09-22"), /'date'/);
    assert.throws(() => readIberiaCalendar(withDay((day) => (day.avios = "28150")), "2026-09-22"), /'avios' de 2026-10-18/);
  });
});

describe("Iberia availability parser", () => {
  test("reads each itinerary as one flight per combination of leg cabins, with that combination's seats", () => {
    const flights = readFlights(fixture("iberia-real.json"), "2026-12-15");
    // 1 leg cabin × 2 on the first itinerary; 1 × 2 × 2 on each of the other four.
    assert.equal(flights.length, 18);
    assert.deepEqual(flights[0], {
      itinerary: 1,
      date: "2026-12-15",
      departureTime: "00:25",
      arrivalDate: "2026-12-15",
      arrivalTime: "18:05",
      origin: "GRU",
      destination: "MAD",
      stops: 1,
      connectingAirports: "CMN",
      durationMinutes: 820,
      cabins: "ECONOMY + BUSINESS",
      airlines: "AT",
      serviceClasses: "E, Z",
      aircraft: "Boeing 787-9, Boeing 737",
      seats: 2,
      fare: "EATFF, ZATFF",
    });
    assert.deepEqual(
      { cabins: flights[1]!.cabins, seats: flights[1]!.seats, serviceClasses: flights[1]!.serviceClasses },
      { cabins: "ECONOMY", seats: 4, serviceClasses: "E, E" },
    );
  });

  test("a connection is business only when every leg is", () => {
    const flights = readFlights(fixture("iberia-availability-gru-fco-connection.json"), "2026-12-12");
    assert.equal(new Set(flights.map((flight) => flight.itinerary)).size, 3);
    assert.equal(flights[0]!.connectingAirports, "LHR");
    assert.equal(filterFlights(flights, { cabins: ["BUSINESS"] }).length, 0);
    const economy = filterFlights(flights, { cabins: ["ECONOMY"] });
    assert.deepEqual(economy.map((flight) => [flight.itinerary, flight.seats]), [[1, 9]]);
    assert.ok(flights.some((flight) => flight.cabins === "PREMIUMTOURIST + BUSINESS" && flight.seats === 8));
  });

  test("an offer without its cabin or seats is an error naming the field", () => {
    const withOffer = (change: (offer: Record<string, unknown>) => void) => {
      const body = JSON.parse(fixture("iberia-real.json")) as { originDestinations: { slices: { segments: { offers: Record<string, unknown>[] }[] }[] }[] };
      change(body.originDestinations[0]!.slices[0]!.segments[0]!.offers[0]!);
      return JSON.stringify(body);
    };
    assert.throws(() => readFlights(withOffer((offer) => delete offer.bookingClass), "2026-12-15"), /'bookingClass'/);
    assert.throws(() => readFlights(withOffer((offer) => delete offer.remainingSeats), "2026-12-15"), /'remainingSeats'/);
  });

  test("a slice without its date or duration is an error naming the field", () => {
    const withSlice = (change: (slice: Record<string, unknown>) => void) => {
      const body = JSON.parse(fixture("iberia-real.json")) as { originDestinations: { slices: Record<string, unknown>[] }[] };
      change(body.originDestinations[0]!.slices[0]!);
      return JSON.stringify(body);
    };
    assert.throws(() => readFlights(withSlice((slice) => delete slice.departureDateTime), "2026-12-15"), /'departureDateTime'/);
    assert.throws(() => readFlights(withSlice((slice) => (slice.arrivalDateTime = "15/12/2026 18:05")), "2026-12-15"), /'arrivalDateTime'/);
    assert.throws(() => readFlights(withSlice((slice) => delete slice.duration), "2026-12-15"), /'duration'/);
  });

  test("filters flights by stops and by cabin", () => {
    const flights = readFlights(fixture("iberia-real-plus1.json"), "2026-12-16");
    assert.equal(new Set(flights.map((flight) => flight.itinerary)).size, 9);
    assert.equal(filterFlights(flights, { maxStops: 0 }).length, 0);
    assert.equal(new Set(filterFlights(flights, { maxStops: 1 }).map((flight) => flight.itinerary)).size, 1);
    // Every itinerary starts with GRU→CMN in economy only.
    assert.equal(filterFlights(flights, { cabins: ["BUSINESS"] }).length, 0);
    assert.equal(new Set(filterFlights(flights, { cabins: ["ECONOMY"] }).map((flight) => flight.itinerary)).size, 9);
  });

  test("builds the date report in K with a booking link per day", () => {
    const report = buildIberiaReport(
      [
        { date: "2026-12-15", avios: 34000 },
        { date: "2027-01-14", avios: 51000 },
      ],
      null,
      route,
    );
    assert.equal(report.min, 34);
    assert.equal(report.max, 51);
    assert.equal(report.text, "Dez 2026: 15\nJan 2027: 14");
    assert.equal(report.days[0]!.link, iberiaBookingLink(route, "2026-12-15"));
    assert.match(iberiaBookingLink(route, "2026-12-15"), /BEGIN_CITY_01=GRU&END_CITY_01=MAD&BEGIN_DAY_01=15&BEGIN_MONTH_01=202612/);
  });
});
