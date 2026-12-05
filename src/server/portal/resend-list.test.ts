import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { readPortalRecipe, readPortalRoute, readSentLogRow, recipeCeiling } from "./portal-rows.ts";
import { buildResendList, smilesFromAlert } from "./resend-list.ts";

const routes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8")).map(readPortalRoute);
const log = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-sent-alerts.json"), "utf8")).map(readSentLogRow);
const now = new Date("2026-12-01T12:00:00Z");
const label = (entry: { origin: string; destination: string; airline: string; cabin: string }) =>
  `${entry.origin}-${entry.destination} ${entry.airline} ${entry.cabin}`;

describe("resend list", () => {
  const list = buildResendList(routes, log, [{ origin: "SCL", destination: "GRU", createdAt: new Date("2026-11-28T10:00:00Z") }], now, 7, []);

  test("lists routes last sent more than a week ago, oldest first", () => {
    assert.deepEqual(list.stale.map(label), [
      "FCO-DXB ITA Airways Executiva",
      "GRU-MIA American Airlines Primeira Classe",
      "DFW-SYD Qantas Primeira Classe",
    ]);
  });

  test("keeps routes with no send at all apart from the stale ones", () => {
    assert.deepEqual(list.neverSent.map(label), ["FOR-LIS Air France Executiva"]);
    assert.equal(list.sentRecently, 3);
  });

  test("leaves inactive routes out", () => {
    const all = [...list.stale, ...list.neverSent].map(label);
    assert.ok(!all.includes("GRU-JFK American Airlines Executiva"));
  });

  test("takes the later of the route's column and the log", () => {
    const fco = list.stale.find((entry) => entry.origin === "FCO")!;
    assert.equal(fco.lastSentAt, "2026-10-07T15:24:40.957545+00:00");
    const mia = list.stale.find((entry) => entry.destination === "MIA")!;
    assert.equal(mia.lastSentAt, "2026-10-23T14:24:44.614+00:00");
  });

  test("counts a send logged without a route by its snapshot", () => {
    const day = buildResendList(routes, log, [], now, 1, []);
    assert.deepEqual(day.stale.map(label).filter((name) => name.startsWith("GIG")), []);
    assert.equal(day.sentRecently, 2);
  });

  test("merges duplicate portal routes into one entry", () => {
    const all = buildResendList(routes, log, [], now, 3, []);
    const scl = all.stale.find((entry) => entry.destination === "SCL")!;
    assert.equal(scl.routeIds.length, 3);
    assert.equal(scl.lastSentAt, "2026-11-27T15:14:20.846+00:00");
  });

  test("a merged entry shows the dates and programs of its most usable copy", () => {
    for (const order of [routes, [...routes].reverse()]) {
      const scl = buildResendList(order, log, [], now, 3, []).stale.find((entry) => entry.destination === "SCL")!;
      assert.equal(scl.dates.kind, "ready");
      assert.equal(scl.programs[0]!.name, "Finnair Plus");
    }
  });

  test("shows the bot's latest search of the pair in either direction", () => {
    const scl = buildResendList(routes, log, [{ origin: "SCL", destination: "GRU", createdAt: new Date("2026-11-28T10:00:00Z") }], now, 3, []).stale.find(
      (entry) => entry.destination === "SCL",
    )!;
    assert.equal(scl.lastBotSearchAt, "2026-11-28T10:00:00.000Z");
    assert.equal(list.stale[0]!.lastBotSearchAt, null);
  });

  test("says when the send log starts", () => {
    assert.equal(list.logStartsAt, "2026-10-07T15:24:40.957545+00:00");
  });
});

describe("portal recipes", () => {
  const recipes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-recipes.json"), "utf8")).map(readPortalRecipe);
  const byName = (name: string) => recipes.find((recipe: { name: string }) => recipe.name === name)!;

  test("reads the programs and the ceiling the portal would search with", () => {
    assert.deepEqual(byName("LHR-HND · Qatar Airways").programs, ["qatar"]);
    assert.deepEqual(byName("LHR-HND · Qatar Airways").ceiling, { kind: "miles", miles: 80000 });
    assert.deepEqual(byName("GIG-YYZ · Air Canada").ceiling, { kind: "none" });
    assert.deepEqual(byName("GRU FRA").ceiling, { kind: "none" });
  });

  test("a ceiling under a thousand miles is unclear, never applied as typed", () => {
    assert.deepEqual(byName("FOR-CDG · Air France").ceiling, { kind: "unclear", text: "108" });
    assert.deepEqual(recipeCeiling("65k"), { kind: "unclear", text: "65k" });
  });

  test("reads the per-direction ceilings the portal sends since 2026-11-25", () => {
    assert.deepEqual(byName("BOG-DOH · Qatar Airways").ceilingOutbound, { kind: "miles", miles: 94500 });
    assert.deepEqual(byName("LHR-HND · Qatar Airways").ceilingReturn, { kind: "none" });
  });

  test("a recipe without its programs is an error", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-recipes.json"), "utf8"))[0];
    delete raw.config.sources;
    assert.throws(() => readPortalRecipe(raw), /config: campo "sources" ausente no portal/);
  });

  test("an entry joins every recipe of its routes, as the portal's search does", () => {
    const scl = buildResendList(routes, log, [], now, 3, []).stale.find((entry) => entry.destination === "SCL")!;
    const [qatar, alaska] = recipes.filter((r: { name: string }) => r.name === "GRU-CMN · Royal Air Maroc");
    const onScl = [
      { ...alaska, routeId: scl.routeIds[0]! },
      { ...qatar, routeId: scl.routeIds[1]!, programs: [...qatar.programs, "tap"] },
    ];
    const recipe = buildResendList(routes, log, [], now, 3, onScl).stale.find((entry) => entry.destination === "SCL")!.recipe!;
    assert.equal(recipe.updatedAt, "2026-11-23T16:16:26.904989+00:00");
    assert.deepEqual(recipe.programs.sort(), ["alaska", "qatar"]);
    assert.deepEqual(recipe.unknownPrograms, ["tap"]);
    assert.deepEqual(recipe.ceilings.find((entry) => entry.program === "qatar"), { program: "qatar", outbound: 77250, return: 77250 });
    // Alaska has no ceiling, so any single ceiling would cut its days.
    assert.equal(recipe.ceiling, null);
    assert.equal(recipe.uniform, false);
    assert.equal(buildResendList(routes, log, [], now, 3, []).stale.find((entry) => entry.destination === "SCL")!.recipe, null);
  });

  test("a program in two recipes keeps the higher ceiling per direction", () => {
    const scl = buildResendList(routes, log, [], now, 3, []).stale.find((entry) => entry.destination === "SCL")!;
    const base = byName("LHR-HND · Qatar Airways");
    const onScl = [
      { ...base, routeId: scl.routeIds[0]!, ceilingOutbound: { kind: "miles", miles: 90000 } },
      { ...base, routeId: scl.routeIds[0]!, ceiling: { kind: "miles", miles: 60000 } },
    ];
    const recipe = buildResendList(routes, log, [], now, 3, onScl).stale.find((entry) => entry.destination === "SCL")!.recipe!;
    assert.deepEqual(recipe.ceilings, [{ program: "qatar", outbound: 90000, return: 80000 }]);
    assert.deepEqual([recipe.names, recipe.count], [["LHR-HND · Qatar Airways"], 2]);
    assert.equal(recipe.ceiling, 90000);
    assert.equal(recipe.uniform, false);
  });
});

describe("portal rows", () => {
  test("a missing field is an error naming it, not a default", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8"))[1];
    delete raw.companhia;
    assert.throws(() => readPortalRoute(raw), /"companhia" ausente no portal/);
  });

  test("a sent row without a snapshot airline is an error", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-sent-alerts.json"), "utf8"))[0];
    delete raw.rota_snapshot.companhia;
    assert.throws(() => readSentLogRow(raw), /rota_snapshot: campo "companhia"/);
  });
});

describe("smiles value of the last alert", () => {
  const list = buildResendList(routes, log, [], now, 7, []);
  const entry = (name: string) => [...list.stale, ...list.neverSent].find((candidate) => label(candidate) === name)!;

  test("takes the top of the range the alert showed", () => {
    assert.deepEqual(entry("FOR-LIS Air France Executiva").smiles, { kind: "miles", miles: 621500 });
  });

  test("takes the single value when the alert showed one", () => {
    assert.deepEqual(entry("GRU-MIA American Airlines Primeira Classe").smiles, { kind: "miles", miles: 300000 });
  });

  test("a route whose alert had no smiles has none", () => {
    assert.equal(entry("FCO-DXB ITA Airways Executiva").smiles, null);
  });

  test("a value in another unit is unreadable, not a ceiling", () => {
    assert.deepEqual(smilesFromAlert([{ name: "Smiles", unit: "Avios", miles: "203700", milesMax: "211300" }]), { kind: "unreadable", text: "203700 a 211300 Avios" });
  });

  test("an old row with miles as a number and no range still reads", () => {
    const route = readPortalRoute({ ...rawRoute(), programas: [{ name: "Smiles", unit: "milhas", miles: 95000 }] });
    assert.deepEqual(smilesFromAlert(route.programs), { kind: "miles", miles: 95000 });
  });
});

function rawRoute() {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8"))[0];
}
