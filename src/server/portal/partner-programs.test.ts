import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { partnerPrograms } from "./partner-programs.ts";
import { readPortalRoute } from "./portal-rows.ts";

const routes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8")).map(readPortalRoute);
const byName = (list: ReturnType<typeof partnerPrograms>) => new Map(list.map((program) => [program.name, program]));

describe("partner programs", () => {
  const american = partnerPrograms(routes, { airline: "American Airlines", origin: "GIG", destination: "DFW", cabin: "Executiva" });
  const programs = byName(american);

  test("brings the portal's value for the same route first", () => {
    assert.deepEqual(programs.get("Finnair Plus")!.thisRoute, { miles: "55000", unit: "Avios", reversed: false });
    assert.equal(american[0]!.thisRoute != null, true);
    assert.equal(american.findIndex((program) => program.thisRoute == null) >= 5, true);
  });

  test("counts how many of the airline's routes use each program", () => {
    assert.equal(programs.get("Smiles")!.routesInPortal, 3);
    assert.equal(programs.get("Smiles")!.inPartnerMap, true);
  });

  test("fills in the partner map's programs the portal never used", () => {
    assert.deepEqual(programs.get("Etihad Guest"), { name: "Etihad Guest", unit: "milhas", routesInPortal: 0, thisRoute: null, inPartnerMap: true, estimate: null });
    assert.equal(programs.get("Finnair Plus")!.unit, "Avios");
    assert.equal(programs.get("Finnair Plus")!.inPartnerMap, false);
  });

  test("uses the opposite direction when the portal only has that one", () => {
    const back = byName(partnerPrograms(routes, { airline: "American Airlines", origin: "DFW", destination: "GIG", cabin: "Executiva" }));
    assert.deepEqual(back.get("Iberia Club")!.thisRoute, { miles: "85000", unit: "Avios", reversed: true });
  });

  test("never mixes cabins or airlines", () => {
    const economy = partnerPrograms(routes, { airline: "American Airlines", origin: "GIG", destination: "DFW", cabin: "Econômica" });
    assert.ok(economy.every((program) => program.thisRoute == null));
    const latam = byName(partnerPrograms(routes, { airline: "LATAM", origin: "GRU", destination: "SCL", cabin: "Executiva" }));
    assert.equal(latam.has("Smiles"), false);
    assert.equal(latam.get("Iberia Club")!.thisRoute!.miles, "34000");
  });

  test("suggests Iberia at the Qatar search's value, only on a Privilege Club card", () => {
    const qatar = { airline: "Qatar Airways", origin: "GRU", destination: "BKK", cabin: "Econômica" };
    const fromQatar = byName(partnerPrograms(routes, { ...qatar, searchedProgram: "Qatar Privilege Club" }));
    assert.equal(fromQatar.get("Iberia Club")!.estimate!.kind, "same_as_search");
    assert.equal(fromQatar.get("Iberia Club")!.unit, "Avios");
    const fromSmiles = byName(partnerPrograms(routes, { ...qatar, searchedProgram: "Smiles" }));
    assert.equal(fromSmiles.get("Iberia Club")?.estimate ?? null, null);
  });

  test("suggests LATAM Pass's fixed chart only on GRU ⇄ DOH", () => {
    const doh = byName(partnerPrograms(routes, { airline: "Qatar Airways", origin: "DOH", destination: "GRU", cabin: "Executiva" }));
    assert.deepEqual(doh.get("LATAM Pass")!.estimate, {
      kind: "fixed",
      miles: 350_400,
      note: "tabela fixa oficial do LATAM Pass, Brasil ↔ Oriente Médio; emissão pelo WhatsApp da LATAM",
    });
    const bkk = byName(partnerPrograms(routes, { airline: "Qatar Airways", origin: "GRU", destination: "BKK", cabin: "Econômica" }));
    assert.equal(bkk.get("LATAM Pass")?.estimate ?? null, null);
  });
});
