import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";

process.env.SEATSAERO_SEARCH_INTERVAL_MS = "1";
const { applySmilesClubPrices } = await import("./seatsaero-club.ts");

// GRU → YYZ on Smiles, 2026-12-10, read on 2026-12-07: the search said 88,000 in
// economy; the Smiles site showed 83,200 with the club, as this detail does.
const trips = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "seatsaero-trips-gru-yyz-smiles.json"), "utf8"));
const now = new Date("2026-12-07T12:00:00Z");
const day = (date: string, miles: number, program = "smiles", updatedAt = "2026-12-07T06:38:56Z") => ({ id: `id-${date}`, date, program, updatedAt, miles, seats: 7, carriers: ["AA"] });
const check = { cabin: "economy" as const, carrierCodes: null, connections: true, maxAgeHours: 48, maxCalls: 30, now };
const session = () => ({ controller: new AbortController() });
const realFetch = globalThis.fetch;

function serve(...bodies: unknown[]) {
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    urls.push(String(input));
    if (bodies.length === 0) throw new Error("O teste não esperava mais chamadas ao Seats Aero.");
    return new Response(JSON.stringify(bodies.shift()), { status: 200, headers: { "x-ratelimit-remaining": "930" } });
  }) as typeof fetch;
  return urls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("seats aero smiles club price", () => {
  test("a Smiles day takes the cheapest club fare of its detail, per cabin", async () => {
    serve(trips, trips);
    const economy = await applySmilesClubPrices(session(), "key", [day("2026-12-10", 88000)], check, () => {});
    assert.deepEqual([economy.days[0]!.miles, economy.days[0]!.carriers, economy.calls, economy.quotaRemaining], [83200, ["AA"], 1, 930]);
    const business = await applySmilesClubPrices(session(), "key", [day("2026-12-10", 454000)], { ...check, cabin: "business" }, () => {});
    assert.equal(business.days[0]!.miles, 430800);
  });

  test("direct only and an airline filter narrow the itineraries the price comes from", async () => {
    serve(trips, trips);
    const direct = await applySmilesClubPrices(session(), "key", [day("2026-12-10", 88000)], { ...check, connections: false }, () => {});
    assert.deepEqual([direct.days[0]!.miles, direct.days[0]!.carriers], [275900, ["AC"]]);
    const aeromexico = await applySmilesClubPrices(session(), "key", [day("2026-12-10", 88000)], { ...check, carrierCodes: ["AM"] }, () => {});
    assert.equal(aeromexico.days[0]!.miles, 211400);
  });

  test("a detail without the club price drops the day instead of showing the price without the club", async () => {
    const broken = structuredClone(trips);
    delete broken.data[3].OptionalPrices.SMILESCLUB;
    serve(broken);
    const result = await applySmilesClubPrices(session(), "key", [day("2026-12-10", 88000), day("2026-12-11", 90000)], check, () => {});
    assert.deepEqual(result.days, []);
    assert.equal(result.unchecked, 2);
    assert.match(result.failure!, /SMILESCLUB/);
  });

  test("over the cap the cheapest days are checked and the rest left out; other programs and stale days pass untouched", async () => {
    const urls = serve(trips);
    const united = day("2026-12-10", 50000, "united");
    const stale = day("2026-12-12", 70000, "smiles", "2026-12-01T00:00:00Z");
    const result = await applySmilesClubPrices(session(), "key", [day("2026-12-11", 99000), day("2026-12-10", 88000), united, stale], { ...check, maxCalls: 1 }, () => {});
    assert.deepEqual(urls.map((url) => url.split("/").at(-1)), ["id-2026-12-10"]);
    assert.equal(result.unchecked, 1);
    assert.deepEqual(result.days.map((kept) => [kept.program, kept.date, kept.miles]), [["united", "2026-12-10", 50000], ["smiles", "2026-12-12", 70000], ["smiles", "2026-12-10", 83200]]);
  });
});
