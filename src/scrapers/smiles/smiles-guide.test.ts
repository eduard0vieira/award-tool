import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { readSeatsAeroRow, type SeatsAeroCabin } from "../seatsaero/seatsaero.scraper.ts";
import { pickGuidedDates, seatsAeroGuide, SmilesGuideError } from "./smiles-guide.ts";

const load = (name: string) => JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, `${name}.json`), "utf8"));
const mco = load("seatsaero-search-gru-mco-smiles");
const daysOf = (cabin: SeatsAeroCabin) => mco.data.map((row: Record<string, unknown>) => readSeatsAeroRow(row, cabin, true)).filter(Boolean);
const realFetch = globalThis.fetch;
const route = { origin: "GRU", destination: "MCO" };
const period = { start: "2026-12-06", end: "2027-11-30" };

function serve(...bodies: unknown[]) {
  const urls: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    urls.push(String(input));
    const body = bodies.shift();
    if (!body) throw new Error("O teste não esperava mais chamadas ao Seats Aero.");
    return new Response(JSON.stringify(body), { status: 200, headers: { "x-ratelimit-remaining": "800" } });
  }) as typeof fetch;
  return urls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("smiles guided by seats aero", () => {
  test("picks the days under the ceiling with the non-club margin", () => {
    const guide = pickGuidedDates({ business: daysOf("business") }, { business: 300000 });
    // 315K on Seats Aero is 298.5K club on Smiles that day: inside the margin.
    assert.deepEqual(guide.dates, ["2026-12-06", "2026-12-20"]);
    assert.equal(guide.seen, 11);
  });

  test("joins the cabins that have a ceiling and ignores the others", () => {
    const guide = pickGuidedDates({ economy: daysOf("economy"), business: daysOf("business") }, { economy: 75000, premium: null });
    assert.deepEqual(guide.dates, ["2027-03-08", "2027-04-05", "2027-06-07", "2027-08-16", "2027-09-20"]);
  });

  test("asks one search for every cabin, without the cabin filter, connections included", async () => {
    const urls = serve(mco);
    const guide = await seatsAeroGuide({ controller: new AbortController() }, "key", route, { economy: 75000, business: 300000 }, period, () => {});
    assert.equal(urls.length, 1);
    assert.equal(new URL(urls[0]!).searchParams.get("cabin"), null);
    assert.equal(new URL(urls[0]!).searchParams.get("only_direct_flights"), null);
    assert.equal(guide.dates.length, 7);
    assert.equal(guide.quotaRemaining, 800);
  });

  test("a route Seats Aero does not follow is an error, not an empty result", async () => {
    serve(load("seatsaero-search-empty"));
    await assert.rejects(
      seatsAeroGuide({ controller: new AbortController() }, "key", { origin: "GIG", destination: "NRT" }, { business: 300000 }, period, () => {}),
      (err) => err instanceof SmilesGuideError && /não tem dado da Smiles em GIG → NRT/.test(err.message),
    );
  });

  test("without a ceiling there is nothing to guide by", async () => {
    serve();
    await assert.rejects(seatsAeroGuide({ controller: new AbortController() }, "key", route, {}, period, () => {}), SmilesGuideError);
  });
});
