import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { buildTapMilesReport, milesSearchBody, readMilesDay, runTapMilesSweep, TapMilesFormatError, type TapMilesDay } from "./tap-miles.ts";

const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");
const route = { origin: "GRU", destination: "FCO" };

function okDay(text: string, date: string) {
  const day = readMilesDay(text, date);
  assert.equal(day.kind, "ok");
  return day as Extract<TapMilesDay, { kind: "ok" }>;
}

describe("TAP Miles&Go day parser", () => {
  test("reads every itinerary with its cheapest fare per cabin and the seats of that itinerary", () => {
    const day = okDay(fixture("tap-miles-gru-fco.json"), "2027-03-15");
    assert.equal(day.itineraries.length, 11);
    assert.equal(day.mixedCabinOffers, 0);
    const first = day.itineraries[0]!;
    assert.deepEqual(
      first.legs.map((leg) => `${leg.flight} ${leg.from}-${leg.to}`),
      ["TP88 GRU-LIS", "TP836 LIS-FCO"],
    );
    assert.equal(first.stops, 1);
    assert.equal(first.durationMinutes, 930);
    assert.deepEqual(first.economy, { points: 38000, taxUsd: 61.3, seats: 7 });
    assert.deepEqual(first.business, { points: 175000, taxUsd: 63.3, seats: 8 });
  });

  test("an itinerary only in a dearer economy offer keeps that offer's price", () => {
    const day = okDay(fixture("tap-miles-gru-fco.json"), "2027-03-15");
    assert.deepEqual(
      day.itineraries.map((itinerary) => itinerary.economy?.points),
      [38000, 38000, 38000, 38000, 38000, 38000, 38000, 60000, 60000, 74000, 89000],
    );
    assert.ok(day.itineraries.every((itinerary) => itinerary.business?.points === 175000));
  });

  test("a partner leg comes through with its own carrier", () => {
    const day = okDay(fixture("tap-miles-gru-fra-star.json"), "2027-03-15");
    const viaLondon = day.itineraries.find((itinerary) => itinerary.legs.length === 3)!;
    assert.deepEqual(
      viaLondon.legs.map((leg) => leg.flight),
      ["TP88", "TP1356", "LH917"],
    );
    assert.equal(viaLondon.legs[2]!.operator, "LH");
    assert.equal(viaLondon.business, null);
  });

  test("no schedule, no seat left and no miles fare are days with no availability, not failures", () => {
    assert.deepEqual(readMilesDay(fixture("tap-miles-no-itinerary.json"), "2027-12-20"), { kind: "no_availability" });
    assert.deepEqual(readMilesDay(fixture("tap-miles-sold-out.json"), "2027-01-02"), { kind: "no_availability" });
    assert.deepEqual(readMilesDay(fixture("tap-miles-no-fare.json"), "2027-01-06"), { kind: "no_availability" });
  });

  test("any other error in the body is a failure", () => {
    const body = JSON.parse(fixture("tap-miles-no-itinerary.json"));
    body.errors[0].code = "500";
    assert.throws(() => readMilesDay(JSON.stringify(body), "2027-12-20"), /recusada \(status 400/);
  });

  test("the WAF page and missing fields are format errors", () => {
    assert.throws(() => readMilesDay("<html>ACCESS DENIED</html>", "2027-03-15"), TapMilesFormatError);
    const body = JSON.parse(fixture("tap-miles-gru-fco.json"));
    delete body.data.offers.listOffers[0].groupFlights[0].seatOutBound;
    assert.throws(() => readMilesDay(JSON.stringify(body), "2027-03-15"), /'seatOutBound'.*oferta 1 de 2027-03-15/);
  });

  test("an offer with executive on only one leg counts as neither cabin", () => {
    const body = JSON.parse(fixture("tap-miles-gru-fco.json"));
    for (const offer of body.data.offers.listOffers) {
      if (offer.outCabin === "C") offer.outbound.cabin = ["Executive", "Economy"];
    }
    const day = okDay(JSON.stringify(body), "2027-03-15");
    assert.equal(day.mixedCabinOffers, 2);
    assert.ok(day.itineraries.every((itinerary) => itinerary.business === null));
  });
});

describe("TAP Miles&Go report", () => {
  const days = new Map<string, TapMilesDay>([
    ["2027-03-15", readMilesDay(fixture("tap-miles-gru-fco.json"), "2027-03-15")],
    ["2027-12-20", { kind: "no_availability" }],
  ]);

  test("each cabin takes the cheapest fare of the day with its seats", () => {
    const report = buildTapMilesReport(days, { businessK: 181, economyK: 53 }, {}, route);
    assert.equal(report.business.text, "Mar 2027: 15 (9)");
    assert.equal(report.economy.text, "Mar 2027: 15 (8)");
    assert.equal(report.economy.days[0]!.valueK, 38);
    assert.match(report.economy.days[0]!.link!, /depDate=15\.03\.2027/);
  });

  test("a ceiling below the fare leaves the cabin empty", () => {
    const report = buildTapMilesReport(days, { businessK: 150, economyK: 53 }, {}, route);
    assert.deepEqual(report.business.days, []);
    assert.equal(report.business.min, null);
  });

  test("a stop limit drops the connecting itineraries", () => {
    const report = buildTapMilesReport(days, { businessK: 181, economyK: 53 }, { maxStops: 0 }, route);
    assert.deepEqual(report.economy.days, []);
  });
});

describe("TAP Miles&Go request", () => {
  test("asks one day in the US market, the only one TAP accepts for miles", () => {
    const body = milesSearchBody(route, "2027-03-05");
    assert.deepEqual(body.departureDate, ["05032027"]);
    assert.equal(body.returnDate, "05032027");
    assert.equal(body.market, "US");
    assert.deepEqual([body.origin, body.destination], [["GRU"], ["FCO"]]);
  });
});

describe("TAP Miles&Go sweep", () => {
  const ok = { status: 200, text: fixture("tap-miles-gru-fco.json") };
  const none = { status: 200, text: fixture("tap-miles-no-itinerary.json") };
  const dates = ["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04"];

  function run(answers: { status: number; text: string }[]) {
    let opened = 0;
    const asked: string[] = [];
    const sweep = runTapMilesSweep(
      {
        openSearch: async () => ({ authorization: `Bearer ${++opened}` }),
        fetchDay: async (_headers, date) => {
          asked.push(date);
          return answers.shift() ?? ok;
        },
        waitTurn: async () => {},
      },
      dates,
      () => {},
      () => {},
      () => false,
    );
    return sweep.then((result) => ({ result, opened: () => opened, asked }));
  }

  test("a day with nothing is no availability, the others carry flights", async () => {
    const { result } = await run([ok, none, ok, ok]);
    assert.equal(result.days.get("2027-03-02")?.kind, "no_availability");
    assert.equal(result.days.get("2027-03-04")?.kind, "ok");
    assert.deepEqual(result.failedDays, []);
  });

  test("an expired authorization reopens the page and asks the same day again", async () => {
    const { result, opened, asked } = await run([ok, { status: 401, text: "" }, ok, ok, ok]);
    assert.equal(opened(), 2);
    assert.deepEqual(asked, ["2027-03-01", "2027-03-02", "2027-03-02", "2027-03-03", "2027-03-04"]);
    assert.equal(result.days.size, 4);
    assert.equal(result.refused, null);
  });

  test("a 401 right after reopening is a refusal and the rest is declared missing", async () => {
    const { result } = await run([ok, { status: 401, text: "" }, { status: 401, text: "" }]);
    assert.equal(result.refused, "HTTP 401");
    assert.deepEqual(
      result.failedDays.map((day) => day.date),
      ["2027-03-02", "2027-03-03", "2027-03-04"],
    );
  });

  test("the firewall page ends the sweep", async () => {
    const { result, asked } = await run([{ status: 429, text: "<html>ACCESS DENIED</html>" }]);
    assert.match(result.refused!, /firewall/);
    assert.deepEqual(asked, ["2027-03-01"]);
    assert.equal(result.failedDays.length, 4);
  });

  test("the same body error three days in a row ends the sweep", async () => {
    const body = JSON.parse(fixture("tap-miles-no-itinerary.json"));
    body.errors[0].code = "41101";
    const wrong = { status: 200, text: JSON.stringify(body) };
    const { result, asked } = await run([wrong, wrong, wrong, ok]);
    assert.equal(asked.length, 3);
    assert.equal(result.failedDays.length, 4);
    assert.match(result.failedDays[3]!.error, /3 dias seguidos/);
  });
});
