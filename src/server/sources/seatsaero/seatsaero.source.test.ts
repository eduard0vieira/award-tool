import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { validateBody } from "../../validation.ts";
import { PartnerValuesDto } from "./partner-values.dto.ts";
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
    await assert.rejects(validateBody(SeatsAeroSearchDto, { ...body, carrier: "Lufthanza" }), /companhia cadastrada no Seats Aero/);
  });

  test("connections need the airline and make another search than direct only", async () => {
    const { carrier: _carrier, ...withoutCarrier } = body;
    await assert.rejects(validateBody(SeatsAeroSearchDto, { ...withoutCarrier, connections: true }), /exige a companhia operadora/);
    const source = Object.create(SeatsAeroSource.prototype) as SeatsAeroSource;
    const direct = source.identity(await validateBody(SeatsAeroSearchDto, body));
    const connecting = source.identity(await validateBody(SeatsAeroSearchDto, { ...body, connections: true }));
    assert.notDeepEqual(direct, connecting);
  });

  test("the same programs in another order are the same search", async () => {
    const source = Object.create(SeatsAeroSource.prototype) as SeatsAeroSource;
    const a = source.identity(await validateBody(SeatsAeroSearchDto, body));
    const b = source.identity(await validateBody(SeatsAeroSearchDto, { ...body, programs: ["aeroplan", "united"] }));
    assert.deepEqual(a, b);
    assert.equal(a.maxAgeHours, 48);
  });
});

describe("partner values request", () => {
  const partners = { origin: "gru", destination: "doh", cabin: "economy", carrier: "Qatar Airways", programs: ["british", "finnair"] };

  test("accepts the airline and the partner programs", async () => {
    const request = await validateBody(PartnerValuesDto, partners);
    assert.equal(request.destination, "DOH");
    assert.equal(request.carrier, "Qatar Airways");
  });

  test("refuses a request without the airline, since other airlines' flights would set the value", async () => {
    const { carrier: _carrier, ...withoutCarrier } = partners;
    await assert.rejects(validateBody(PartnerValuesDto, withoutCarrier), /companhia cadastrada no Seats Aero/);
  });
});

