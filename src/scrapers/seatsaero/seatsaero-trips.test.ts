import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";

process.env.SEATSAERO_SEARCH_INTERVAL_MS = "1";
const { readSeatsAeroRow, searchSeatsAero } = await import("./seatsaero.scraper.ts");
const { checkCarrierPrices } = await import("./seatsaero-trips.ts");

const load = (name: string) => JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, `${name}.json`), "utf8"));
// GRU → FCO business on Smiles, read on 2026-12-03: 12-08 KLM only, 12-21 Air France and KLM, 12-30 Air France only.
const search = load("seatsaero-search-gru-fco-smiles");
const trips = load("seatsaero-trips-gru-fco");
const days = search.data.map((row: Record<string, unknown>) => readSeatsAeroRow(row, "business", true));
const byDate = (date: string) => days.find((day: { date: string }) => day.date === date);
const check = { cabin: "business" as const, carrierCodes: ["AF"], ceiling: null, maxAgeHours: 48, maxCalls: 30, now: new Date("2026-12-03T18:00:00Z") };
const session = () => ({ controller: new AbortController() });
const realFetch = globalThis.fetch;

function serve(...bodies: { status?: number; body: unknown }[]) {
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    urls.push(String(input));
    const next = bodies.shift();
    if (!next) throw new Error("O teste não esperava mais chamadas ao Seats Aero.");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { "x-ratelimit-remaining": "900" } });
  }) as typeof fetch;
  return urls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("seats aero connections", () => {
  test("reads a connecting day from the any-itinerary fields, with every airline of the day", () => {
    assert.deepEqual(
      days.map((day: { date: string; miles: number; seats: number; carriers: string[] }) => [day.date, day.miles, day.seats, day.carriers]),
      [
        ["2026-12-08", 911000, 7, ["KL"]],
        ["2026-12-21", 745000, 6, ["AF", "KL"]],
        ["2026-12-30", 745000, 5, ["AF"]],
      ],
    );
    assert.equal(readSeatsAeroRow(search.data[1], "business"), null);
  });

  test("a day only the raw fields mark available still counts with connections", () => {
    const mco = load("seatsaero-search-gru-mco-smiles");
    const row = mco.data.find((candidate: { Date: string }) => candidate.Date === "2027-01-15");
    assert.equal(row.JAvailable, false);
    const day = readSeatsAeroRow(row, "business", true)!;
    assert.deepEqual([day.miles, day.seats, day.carriers], [734000, 8, ["AV"]]);
  });

  test("searches without the direct-only filter", async () => {
    const urls = serve({ body: search });
    await searchSeatsAero(session(), "key", { origin: "GRU", destination: "FCO", cabin: "business", programs: ["smiles"], startDate: "2026-12-03", endDate: "2027-12-01", connections: true }, () => {});
    assert.equal(new URL(urls[0]!).searchParams.get("only_direct_flights"), null);
  });

  test("opens only the day mixing airlines and prices the chosen airline's own itineraries", async () => {
    const urls = serve({ body: trips });
    const result = await checkCarrierPrices(session(), "key", days, check, () => {});
    assert.deepEqual(urls, [`https://seats.aero/partnerapi/trips/${byDate("2026-12-21").id}`]);
    assert.equal(result.calls, 1);
    assert.equal(result.quotaRemaining, 900);
    const mixed = result.days.find((day) => day.date === "2026-12-21")!;
    assert.deepEqual([mixed.miles, mixed.seats, mixed.carriers], [745000, 6, ["AF"]]);
    assert.deepEqual(result.days.find((day) => day.date === "2026-12-30"), byDate("2026-12-30"));
    assert.ok(result.days.some((day) => day.date === "2026-12-08"), "the KLM-only day is left for the report to count as another airline");
  });

  test("a mixed day whose cheapest price is already over the ceiling costs no call", async () => {
    const urls = serve();
    const result = await checkCarrierPrices(session(), "key", days, { ...check, ceiling: 700000 }, () => {});
    assert.equal(urls.length, 0);
    assert.equal(result.days.length, 3);
  });

  test("a detail without the airline in the cabin drops the day and counts it", async () => {
    serve({ body: trips });
    const result = await checkCarrierPrices(session(), "key", days, { ...check, cabin: "first" }, () => {});
    assert.equal(result.noCarrierTrip, 1);
    assert.ok(!result.days.some((day) => day.date === "2026-12-21"));
  });

  test("past the call cap or after a failed call the day is unchecked, never kept with a mixed price", async () => {
    const capped = await checkCarrierPrices(session(), "key", days, { ...check, maxCalls: 0 }, () => {});
    assert.equal(capped.unchecked, 1);
    assert.ok(!capped.days.some((day) => day.date === "2026-12-21"));

    serve({ status: 429, body: { message: "rate limited" } });
    const failed = await checkCarrierPrices(session(), "key", days, check, () => {});
    assert.equal(failed.unchecked, 1);
    assert.match(failed.failure!, /HTTP 429/);
  });
});
