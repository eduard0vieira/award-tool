import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { readPortalRoute, readSentLogRow } from "./portal-rows.ts";
import { buildResendList } from "./resend-list.ts";

const routes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8")).map(readPortalRoute);
const log = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-sent-alerts.json"), "utf8")).map(readSentLogRow);
const now = new Date("2026-12-01T12:00:00Z");
const label = (entry: { origin: string; destination: string; airline: string; cabin: string }) =>
  `${entry.origin}-${entry.destination} ${entry.airline} ${entry.cabin}`;

describe("resend list", () => {
  const list = buildResendList(routes, log, [{ origin: "SCL", destination: "GRU", createdAt: new Date("2026-11-28T10:00:00Z") }], now, 7);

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
    const day = buildResendList(routes, log, [], now, 1);
    assert.deepEqual(day.stale.map(label).filter((name) => name.startsWith("GIG")), []);
    assert.equal(day.sentRecently, 2);
  });

  test("merges duplicate portal routes into one entry", () => {
    const all = buildResendList(routes, log, [], now, 3);
    const scl = all.stale.find((entry) => entry.destination === "SCL")!;
    assert.equal(scl.routeIds.length, 3);
    assert.equal(scl.lastSentAt, "2026-11-27T15:14:20.846+00:00");
  });

  test("a merged entry shows the dates and programs of its most usable copy", () => {
    for (const order of [routes, [...routes].reverse()]) {
      const scl = buildResendList(order, log, [], now, 3).stale.find((entry) => entry.destination === "SCL")!;
      assert.equal(scl.dates.kind, "ready");
      assert.equal(scl.programs[0]!.name, "Finnair Plus");
    }
  });

  test("shows the bot's latest search of the pair in either direction", () => {
    const scl = buildResendList(routes, log, [{ origin: "SCL", destination: "GRU", createdAt: new Date("2026-11-28T10:00:00Z") }], now, 3).stale.find(
      (entry) => entry.destination === "SCL",
    )!;
    assert.equal(scl.lastBotSearchAt, "2026-11-28T10:00:00.000Z");
    assert.equal(list.stale[0]!.lastBotSearchAt, null);
  });

  test("says when the send log starts", () => {
    assert.equal(list.logStartsAt, "2026-10-07T15:24:40.957545+00:00");
  });
});

describe("portal rows", () => {
  test("a missing field is an error naming it, not a default", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-routes.json"), "utf8"))[1];
    delete raw.companhia;
    assert.throws(() => readPortalRoute(raw), /"companhia" não veio do portal/);
  });

  test("a sent row without a snapshot airline is an error", () => {
    const raw = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-sent-alerts.json"), "utf8"))[0];
    delete raw.rota_snapshot.companhia;
    assert.throws(() => readSentLogRow(raw), /rota_snapshot: o campo "companhia"/);
  });
});
