import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { readAaDayRoutes } from "./aa.scraper.ts";

const day = fs.readFileSync(path.join(FIXTURES_DIR, "aa-day-GRU-BOS.json"), "utf8");

describe("AA day routes", () => {
  test("keeps only the itineraries at the day's miles", () => {
    assert.deepEqual(readAaDayRoutes(day, "business", null, 57500, "2027-03-03"), ["GIG–JFK"]);
  });

  test("lists every route that costs the day's miles or less", () => {
    assert.deepEqual(readAaDayRoutes(day, "business", null, 71500, "2027-03-03").sort(), ["GIG–JFK", "MIA", "MIA–IND", "MIA–MCO"]);
  });

  test("respects the stops filter of the search", () => {
    assert.deepEqual(readAaDayRoutes(day, "business", 1, 71500, "2027-03-03"), ["MIA"]);
  });

  test("reads a day without award as no routes", () => {
    const empty = JSON.stringify({ SearchData: { itineraryResult: { error: "309", slices: [] } } });
    assert.deepEqual(readAaDayRoutes(empty, "business", null, 57500, "2027-03-03"), []);
  });

  test("fails on a page without the connecting cities", () => {
    const changed = day.replaceAll('"connectingCities"', '"connections"');
    assert.throws(() => readAaDayRoutes(changed, "business", null, 57500, "2027-03-03"), /slices\[\]\.connectingCities/);
  });
});
