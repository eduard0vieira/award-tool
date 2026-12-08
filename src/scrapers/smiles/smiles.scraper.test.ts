import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import {
  detailEstimate,
  buildSmilesReport,
  smilesBookingLink,
  error452,
  periodBounds,
  readSmilesResponse,
  SmilesOutOfSaleWindowError,
  SmilesTransientError,
  SmilesUpstreamError,
} from "./smiles.scraper.ts";

const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");

describe("Smiles response parser", () => {
  test("reads flights and the 7-day calendar from a GOL route", () => {
    const response = readSmilesResponse(fixture("smiles-real.json"), "2026-10-13")!;
    assert.equal(response.flights.length, 8);
    assert.deepEqual(response.flights[0], {
      cabin: "economy",
      stops: 1,
      seats: 9,
      miles: 138000,
      fare: "SMILES_CLUB",
      milesWithoutClub: 146000,
      feeReais: 326.41,
      airline: "GOL (G3)",
      dataSource: "G3",
      detail: {
        departureDate: "2026-10-13",
        departureTime: "06:00",
        departureAirport: "GRU",
        arrivalDate: "2026-10-13",
        arrivalTime: "16:50",
        arrivalAirport: "MIA",
        connectingAirports: "BSB",
        connections: ["BSB"],
        durationMinutes: 710,
        flightNumbers: "1454, 7748",
        aircraft: "738, 7M8",
        serviceClasses: "U, U",
        airlineCode: "G3",
        rawCabin: "ECONOMIC",
        operatingCarriers: [
          { code: "G3", name: "GOL (G3)" },
          { code: "G3", name: "GOL (G3)" },
        ],
      },
    });
    assert.deepEqual(response.calendar.slice(0, 3), [
      { date: "2026-10-10", miles: 164000 },
      { date: "2026-10-11", miles: 119000 },
      { date: "2026-10-12", miles: 119000 },
    ]);
  });

  test("reads who operates each leg, apart from the airline that sells it", () => {
    const flights = readSmilesResponse(fixture("smiles-real-congener.json"), "2026-10-29")!.flights;
    const soldByAf = flights.filter((flight) => flight.detail.airlineCode === "AF");
    const operators = new Set(soldByAf.map((flight) => flight.detail.operatingCarriers!.map((carrier) => carrier.code).join("+")));
    assert.ok(operators.has("AF+AF"));
    assert.ok(operators.has("KL+AF+AF"));
    assert.ok(operators.has("G3+AF+AF"));
    assert.deepEqual(soldByAf[0]!.detail.operatingCarriers![0], { code: "AF", name: "AIR FRANCE" });
  });

  test("reads a partner flight's connection from its legs, where airportStop is missing", () => {
    const flights = readSmilesResponse(fixture("smiles-real-partners.json"), "2026-12-07")!.flights;
    const viaMia = flights.find((flight) => flight.detail.flightNumbers.includes(",") && flight.detail.connections?.includes("MIA"));
    assert.deepEqual(viaMia?.detail.connections, ["MIA"]);
    assert.equal(viaMia?.detail.connectingAirports, "MIA");
    assert.ok(flights.some((flight) => flight.detail.connections?.join() === "JFK,LGA"), "a change of airport lists both");
  });

  test("marks the connection unknown when the legs do not match the stops, keeping the flight", () => {
    const raw = JSON.parse(fixture("smiles-real-partners.json"));
    const flight = raw.requestedFlightSegmentList[0].flightList[0];
    flight.legList = flight.legList.slice(0, 1);
    raw.requestedFlightSegmentList[0].flightList = [flight];
    const [parsed] = readSmilesResponse(JSON.stringify(raw), "2026-12-07")!.flights;
    assert.equal(parsed!.detail.connections, null);
    assert.equal(parsed!.detail.connectingAirports, "não informado");
  });

  test("marks the operator unknown instead of guessing when a leg does not say", () => {
    const raw = JSON.parse(fixture("smiles-real-congener.json"));
    const flight = raw.requestedFlightSegmentList[0].flightList[0];
    delete flight.legList[1].operationAirline;
    raw.requestedFlightSegmentList[0].flightList = [flight];
    const [parsed] = readSmilesResponse(JSON.stringify(raw), "2026-10-29")!.flights;
    assert.equal(parsed!.detail.operatingCarriers, null);
  });

  test("keeps a partner flight's fee as null instead of zero", () => {
    const response = readSmilesResponse(fixture("smiles-real-congener.json"), "2026-10-29")!;
    assert.equal(response.flights.length, 40);
    assert.equal(response.calendar.length, 0);
    assert.equal(response.flights[0]!.feeReais, null);
    assert.equal(response.flights[0]!.dataSource, "AMADEUS");
  });

  test("tells an out-of-sale date apart from an unknown airport on 452", () => {
    const route = { origin: "gru", destination: "xqz" };
    assert.ok(error452(fixture("smiles-452-date.json"), route, "2027-09-01") instanceof SmilesOutOfSaleWindowError);
    assert.match(error452(fixture("smiles-452-airport.json"), route, "2027-09-01").message, /GRU → XQZ/);
    assert.ok(error452(fixture("smiles-452-upstream-503.json"), route, "2026-10-06") instanceof SmilesUpstreamError);
    assert.ok(error452(fixture("smiles-452-flightlist.json"), route, "2026-10-20") instanceof SmilesTransientError);
  });

  test("builds one section per cabin with seats in the copied text", () => {
    const response = readSmilesResponse(fixture("smiles-real.json"), "2026-10-13")!;
    assert.deepEqual(
      buildSmilesReport([response], {}).map((section) => [section.label, section.min, section.max, section.text]),
      [
        ["Econômica", 138, 138, "Out 2026: 13 (9)"],
        ["Conforto", 219.5, 219.5, "Out 2026: 13 (9)"],
        ["Executiva", 887, 887, "Out 2026: 13 (9)"],
      ],
    );
  });

  test("a guided search reports the cabins without a ceiling as not searched, not as empty", async () => {
    const { searchedSmilesCabins } = await import("./smiles.scraper.ts");
    const response = readSmilesResponse(fixture("smiles-real.json"), "2026-10-13")!;
    const ceilings = { economy: 140000, premium: null, business: null };
    const searched = searchedSmilesCabins(ceilings, true);
    assert.deepEqual(searched, ["economy"]);
    assert.deepEqual(searchedSmilesCabins(ceilings, false), ["economy", "premium", "business"]);
    const [economy, premium] = buildSmilesReport([response], ceilings, undefined, searched);
    assert.equal(economy!.min, 138);
    assert.deepEqual(premium!.days, []);
    assert.match(premium!.emptyReason!, /não pesquisada/);
  });

  test("caps a cabin without a ceiling at the highest one, the most the sweep covered", () => {
    const response = readSmilesResponse(fixture("smiles-real.json"), "2026-10-13")!;
    const [economy, premium, business] = buildSmilesReport([response], { economy: 140000, premium: null, business: 230000 });
    assert.equal(economy!.min, 138);
    assert.equal(premium!.min, 219.5);
    assert.deepEqual(business!.days, []);

    const [, onlyEconomyCap] = buildSmilesReport([response], { economy: 140000 });
    assert.deepEqual(onlyEconomyCap!.days, []);
    assert.equal(onlyEconomyCap!.emptyReason, "Nenhuma disponibilidade até 140K (maior teto preenchido) nesse período.");
  });

  test("links each date to the site's search for that day", () => {
    const response = readSmilesResponse(fixture("smiles-real.json"), "2026-10-13")!;
    const [economy] = buildSmilesReport([response], {}, { origin: "GRU", destination: "MIA" });
    assert.equal(economy!.days[0]!.link, smilesBookingLink({ origin: "GRU", destination: "MIA" }, "2026-10-13"));
    assert.match(economy!.days[0]!.link!, /departureDate=1791892800000&.*originAirport=GRU&destinationAirport=MIA$/);
  });
});

describe("Smiles partner flag", () => {
  test("a GOL answer without hasCongener is an error naming the field", async () => {
    const { hasHiddenPartners } = await import("./smiles.scraper.ts");
    const raw = JSON.parse(fixture("smiles-real-gol-with-partners.json"));
    assert.equal(hasHiddenPartners(JSON.stringify(raw), "2026-12-07"), true);
    delete raw.hasCongener;
    assert.throws(() => hasHiddenPartners(JSON.stringify(raw), "2026-12-07"), /hasCongener/);
  });
});

describe("Smiles search period", () => {
  test("counts tomorrow and the sale window in Brazil's date, not UTC's", () => {
    const lateEvening = new Date("2026-12-06T02:30:00Z");

    assert.deepEqual(periodBounds({ from: "2026-12-06", until: "2026-12-10" }, lateEvening), { start: "2026-12-06", end: "2026-12-10" });
    assert.equal(periodBounds({}, lateEvening).end, "2027-10-30");
  });
});

describe("Smiles detail estimate", () => {
  test("counts one call per day, two when partners hide, at the measured pace", () => {
    assert.equal(detailEstimate(280), "Estimativa sem bloqueio: 280 a 560 consultas, 37 a 75 min.");
    assert.equal(detailEstimate(3), "Estimativa sem bloqueio: 3 a 6 consultas, cerca de 1 min.");
  });
});
