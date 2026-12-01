import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { validateBody } from "../../validation.ts";
import { SeatsAeroSearchDto } from "./seatsaero-search.dto.ts";
import { SeatsAeroSource } from "./seatsaero.source.ts";

const body = { origin: "gru", destination: "fra", cabin: "business", programs: ["united", "aeroplan"], carrier: "Lufthansa" };

describe("seats aero request", () => {
  test("accepts a known cabin, programs and airline", async () => {
    const request = await validateBody(SeatsAeroSearchDto, body);
    assert.equal(request.origin, "GRU");
    assert.deepEqual(request.programs, ["united", "aeroplan"]);
  });

  test("refuses a program the API does not serve, since it would answer it as no availability", async () => {
    await assert.rejects(validateBody(SeatsAeroSearchDto, { ...body, programs: ["united", "tap"] }), /Cada programa deve ser um destes/);
  });

  test("refuses an empty program list and an airline it cannot map to codes", async () => {
    await assert.rejects(validateBody(SeatsAeroSearchDto, { ...body, programs: [] }), /pelo menos um programa/);
    await assert.rejects(validateBody(SeatsAeroSearchDto, { ...body, carrier: "Lufthanza" }), /companhia que o bot conhece/);
  });

  test("the same programs in another order are the same search", async () => {
    const source = Object.create(SeatsAeroSource.prototype) as SeatsAeroSource;
    const a = source.identity(await validateBody(SeatsAeroSearchDto, body));
    const b = source.identity(await validateBody(SeatsAeroSearchDto, { ...body, programs: ["aeroplan", "united"] }));
    assert.deepEqual(a, b);
    assert.equal(a.maxAgeHours, 48);
  });
});
