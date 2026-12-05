import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";

process.env.SEATSAERO_SEARCH_INTERVAL_MS = "1";
const { readSeatsAeroRow, searchSeatsAero, SeatsAeroError } = await import("./seatsaero.scraper.ts");
const { buildSeatsAeroReport } = await import("./seatsaero-report.ts");

const fixture = (name: string) => JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, `seatsaero-search-${name}.json`), "utf8"));
const business = fixture("gru-fra-business");
const query = { origin: "GRU", destination: "FRA", cabin: "business" as const, programs: ["aeroplan", "united", "lifemiles"], startDate: "2026-12-01", endDate: "2027-12-01" };
const session = () => ({ controller: new AbortController() });
const realFetch = globalThis.fetch;

type Served = { status?: number; body: unknown; headers?: Record<string, string> };
function serve(...responses: Served[]) {
  const urls: URL[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    urls.push(new URL(String(input)));
    const next = responses.shift();
    if (!next) throw new Error("O teste não esperava mais chamadas ao Seats Aero.");
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json", "x-ratelimit-remaining": "990", ...next.headers },
    });
  }) as typeof fetch;
  return urls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("seats aero rows", () => {
  test("reads a direct business day with its program, price, seats and operating airline", () => {
    assert.deepEqual(readSeatsAeroRow(business.data[1], "business"), {
      id: business.data[1].ID,
      date: "2026-12-08",
      program: "aeroplan",
      updatedAt: business.data[1].UpdatedAt,
      miles: 80000,
      seats: 9,
      carriers: ["LH"],
    });
  });

  test("a day without the cabin is not a day", () => {
    const page = fixture("page-1");
    assert.equal(readSeatsAeroRow(page.data[0], "business"), null);
  });

  test("a missing field is an error naming it, never a default", () => {
    const row = structuredClone(business.data[0]);
    delete row.JDirectRemainingSeats;
    assert.throws(() => readSeatsAeroRow(row, "business"), /"JDirectRemainingSeats" ausente/);
  });

  test("zero seats or miles on an available day are unknown, not none", () => {
    const row = { ...business.data[0], JDirectRemainingSeats: 0, JDirectMileageCost: 0 };
    const day = readSeatsAeroRow(row, "business")!;
    assert.equal(day.seats, null);
    assert.equal(day.miles, null);
  });
});

describe("seats aero search", () => {
  test("asks for direct flights of the chosen programs and cabin", async () => {
    const urls = serve({ body: business });
    const result = await searchSeatsAero(session(), "key", query, () => {});
    assert.equal(result.days.length, 12);
    assert.equal(result.calls, 1);
    assert.equal(result.quotaRemaining, 990);
    const params = urls[0]!.searchParams;
    assert.equal(params.get("sources"), "aeroplan,united,lifemiles");
    assert.equal(params.get("only_direct_flights"), "true");
    assert.equal(params.get("cabin"), "business");
    assert.equal(params.get("cursor"), null);
  });

  test("moves through pages with the first cursor and a growing skip", async () => {
    const page1 = fixture("page-1");
    const urls = serve({ body: page1 }, { body: fixture("page-2") }, { body: fixture("empty") });
    const result = await searchSeatsAero(session(), "key", { ...query, cabin: "economy" }, () => {});
    assert.equal(result.calls, 3);
    assert.deepEqual(
      urls.map((url) => [url.searchParams.get("cursor"), url.searchParams.get("skip")]),
      [
        [null, null],
        [String(page1.cursor), "5"],
        [String(page1.cursor), "10"],
      ],
    );
    assert.equal(result.days.length, 4);
  });

  test("an empty answer is no availability, not an error", async () => {
    serve({ body: fixture("empty") });
    const result = await searchSeatsAero(session(), "key", query, () => {});
    assert.deepEqual(result.days, []);
  });

  test("a program the API does not serve is refused before any call", async () => {
    const urls = serve();
    await assert.rejects(searchSeatsAero(session(), "key", { ...query, programs: ["united", "tap"] }, () => {}), /não atendidos: tap/);
    assert.equal(urls.length, 0);
  });

  test("a refused key and a spent quota are errors that say so", async () => {
    serve({ status: 401, body: { message: "unauthorized" } });
    await assert.rejects(searchSeatsAero(session(), "key", query, () => {}), (err: unknown) => err instanceof SeatsAeroError && err.http === 401);
    serve({ status: 429, body: { message: "rate limited" }, headers: { "x-ratelimit-reset": "7200" } });
    await assert.rejects(searchSeatsAero(session(), "key", query, () => {}), /Seats Aero: cota diária esgotada \(HTTP 429\)\. Renovação em 2h/);
  });

  test("an answer without hasMore is an error, not the last page", async () => {
    const { hasMore: _hasMore, ...withoutHasMore } = business;
    serve({ body: withoutHasMore });
    await assert.rejects(searchSeatsAero(session(), "key", query, () => {}), /"hasMore" ausente/);
  });
});

describe("seats aero report", () => {
  const days = business.data.map((row: Record<string, unknown>) => readSeatsAeroRow(row, "business")).filter(Boolean);
  const base = { programs: query.programs, ceiling: null, maxAgeHours: 1000, carrierCodes: null, colorClass: "cabin-business", now: new Date("2026-12-01T15:00:00Z") };

  test("one section per program, in the portal's names, with seats in the dates", () => {
    const { sections } = buildSeatsAeroReport(days, base);
    assert.deepEqual(
      sections.map((section) => [section.label, section.days.length, section.min, section.max]),
      [
        ["Air Canada Aeroplan", 5, 80, 80],
        ["United MileagePlus", 7, 110, 110],
        ["Avianca LifeMiles", 0, null, null],
      ],
    );
    assert.equal(sections[0]!.text, "Dez 2026: 08 (9), 10 (9), 13 (9), 24 (9)\nFev 2027: 09 (6)");
    assert.equal(sections[1]!.text, "Dez 2026: 07 (9), 08 (9), 09 (2), 10 (9), 13 (9), 24 (9)\nFev 2027: 09 (6)");
    assert.deepEqual(sections[0]!.days[0]!.carriers, [{ code: "LH", name: "Lufthansa" }]);
  });

  test("keeps only the chosen operating airline and counts the rest", () => {
    assert.equal(buildSeatsAeroReport(days, { ...base, carrierCodes: ["LH"] }).excluded.otherCarrier, 0);
    const turkish = buildSeatsAeroReport(days, { ...base, carrierCodes: ["TK"] });
    assert.equal(turkish.excluded.otherCarrier, 12);
    assert.ok(turkish.sections.every((section) => section.days.length === 0));
  });

  test("drops days over the ceiling and days older than the age limit, counting each", () => {
    assert.equal(buildSeatsAeroReport(days, { ...base, ceiling: 90000 }).excluded.overCeiling, 7);
    const fresh = buildSeatsAeroReport(days, { ...base, maxAgeHours: 24 });
    assert.equal(fresh.excluded.stale, 1);
    assert.ok(!fresh.sections[1]!.days.some((day) => day.date === "2026-12-09"));
  });
});
