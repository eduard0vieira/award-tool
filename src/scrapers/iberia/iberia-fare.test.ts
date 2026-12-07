import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { readFarePrice } from "./iberia-fare.ts";
import { IberiaFormatError } from "./iberia.scraper.ts";

const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");

describe("Iberia fare price", () => {
  test("takes the all-Avios option and its taxes", () => {
    assert.deepEqual(readFarePrice(fixture("iberia-fare-gru-fco-connection-economy.json"), "GRU-FCO 2027-02-10"), { avios: 53250, taxUsd: 118.5 });
    assert.deepEqual(readFarePrice(fixture("iberia-fare-gru-fco-direct-business.json"), "GRU-FCO 2027-02-10"), { avios: 153500, taxUsd: 29.4 });
  });

  test("an answer without an all-Avios option is a format error, not a price", () => {
    const body = JSON.parse(fixture("iberia-fare-gru-fco-direct-business.json"));
    body.offers[0].redemptionOptions = body.offers[0].redemptionOptions.filter((option: { totalCash: { fare: number } }) => option.totalCash.fare > 0);
    assert.throws(() => readFarePrice(JSON.stringify(body), "GRU-FCO 2027-02-10"), /0 opções só em Avios/);
  });

  test("missing fields name the field", () => {
    const body = JSON.parse(fixture("iberia-fare-gru-fco-direct-business.json"));
    delete body.offers[0].redemptionOptions[0].totalPoints;
    assert.throws(() => readFarePrice(JSON.stringify(body), "GRU-FCO 2027-02-10"), /'totalPoints'/);
    assert.throws(() => readFarePrice("<html></html>", "GRU-FCO 2027-02-10"), IberiaFormatError);
  });
});
