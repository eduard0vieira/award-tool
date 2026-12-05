import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../../core/paths.ts";
import { readFlights } from "../../../scrapers/iberia/iberia.scraper.ts";
import { summarizeRouteCheck } from "./iberia-route-check.ts";

const flights = readFlights(fs.readFileSync(path.join(FIXTURES_DIR, "iberia-real.json"), "utf8"), "2026-12-15");

describe("Iberia route check", () => {
  test("counts only itineraries flown entirely by the airline, in the cabin", () => {
    const [day] = summarizeRouteCheck(["2026-12-15"], flights, [], ["AT"], "ECONOMY");
    // Business had 2 seats on the second leg only; economy, the cabin asked, had 4 end to end.
    assert.deepEqual(day, { date: "2026-12-15", flights: 5, matching: 1, seats: 4 });
  });

  test("an airline Iberia does not show that day is no match, not an error", () => {
    const [day] = summarizeRouteCheck(["2026-12-15"], flights, [], ["QR"], "ECONOMY");
    assert.equal(day!.matching, 0);
    assert.equal(day!.error, undefined);
  });

  test("a day Iberia refused says why instead of looking empty", () => {
    const [, refused] = summarizeRouteCheck(["2026-12-15", "2026-12-20"], flights, [{ date: "2026-12-20", error: "tela de erro" }], ["AT"], "ECONOMY");
    assert.deepEqual(refused, { date: "2026-12-20", flights: 0, matching: 0, seats: null, error: "tela de erro" });
  });
});
