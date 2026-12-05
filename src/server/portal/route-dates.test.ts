import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { FIXTURES_DIR } from "../../core/paths.ts";
import { readPortalRoute } from "./portal-rows.ts";
import { assessDates, parseDateText, saoPauloToday } from "./route-dates.ts";

const now = new Date("2026-12-01T12:00:00Z");
const routes = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "portal-route-dates.json"), "utf8")).map(readPortalRoute);
const route = (origin: string, destination: string) => routes.find((r: { origin: string; destination: string }) => r.origin === origin && r.destination === destination)!;
const assess = (origin: string, destination: string) => {
  const found = route(origin, destination);
  return assessDates(found.dateTexts, found.lastSearchAt, now);
};

describe("portal route dates", () => {
  test("dates searched in the last week, with seats ahead on both legs, are ready", () => {
    assert.deepEqual(assess("GRU", "JFK"), {
      kind: "ready",
      future: { outbound: 33, inbound: 89 },
      nextDate: "2026-12-02",
      searchedAt: "2026-11-25T17:34:29.27+00:00",
    });
  });

  test("reads the variants the portal renders: emoji lines, MON/YY, 4+ seats, bare days", () => {
    assert.equal(assess("GRU", "PRG").kind, "check");
    assert.equal(assess("BSB", "LIS").kind, "check");
    assert.equal(assess("CDG", "HND").kind, "ready");
    assert.deepEqual(assess("GRU", "MAD"), { kind: "expired", lastDate: "2026-09-16" });
  });

  test("future dates never searched by the portal need a check first", () => {
    const mia = assess("MVD", "MIA");
    assert.equal(mia.kind, "check");
    assert.deepEqual(mia.kind === "check" && mia.reasons, ["never_searched"]);
  });

  test("a leg whose dates all passed sends the route to a check", () => {
    const fra = assess("GIG", "FRA");
    assert.equal(fra.kind, "check");
    assert.deepEqual(fra.kind === "check" && fra.reasons, ["stale_search", "leg_expired"]);
    assert.deepEqual(fra.kind === "check" && fra.future, { outbound: 7, inbound: 0 });
  });

  test("off-peak and partner texts count, and when every date passed the route is expired", () => {
    assert.ok(route("BOG", "MAD").dateTexts.some((text: { field: string }) => text.field === "datas_ida_text_offpeak"));
    assert.deepEqual(assess("BOG", "MAD"), { kind: "expired", lastDate: "2026-11-25" });
    assert.deepEqual(assess("VCP", "MDZ"), { kind: "expired", lastDate: "2026-08-02" });
  });

  test("a route with no date text at all has no dates", () => {
    assert.deepEqual(assess("GIG", "LIS"), { kind: "no_dates" });
  });

  test("a line that cannot be read is reported with the line, never as no dates", () => {
    assert.deepEqual(assess("GRU", "AMM"), {
      kind: "unreadable",
      field: "datas_volta_text",
      line: "Ago 2026: 23 (2), 26 (2,2,2), 27 (1), 29 (2), 30 (1), 31 (2)",
    });
  });

  test("reads the programs as the portal lists them", () => {
    assert.deepEqual(route("VCP", "MDZ").programs, [{ name: "Azul Fidelidade", unit: "pontos", miles: "56000", milesMax: "128000" }]);
  });
});

describe("date text", () => {
  test("a date that does not exist is unreadable", () => {
    assert.deepEqual(parseDateText("Fev 2027: 30 (2)"), { kind: "unreadable", line: "Fev 2027: 30 (2)" });
  });

  test("an unknown month is unreadable", () => {
    assert.deepEqual(parseDateText("DATAS*"), { kind: "unreadable", line: "DATAS*" });
  });

  test("reads English months and unknown seat counts", () => {
    assert.deepEqual(parseDateText("Sept 2027: 01 (?), 02\nAug 27: 3"), { kind: "dates", dates: ["2027-09-01", "2027-09-02", "2027-08-03"] });
  });

  test("today is São Paulo's even after the UTC date turned", () => {
    assert.equal(saoPauloToday(new Date("2026-12-02T01:30:00Z")), "2026-12-01");
  });

  test("a date for today no longer counts", () => {
    const late = new Date("2026-12-02T01:30:00Z");
    assert.deepEqual(assessDates([{ field: "datas_ida_text", leg: "outbound", text: "Dez 2026: 01 (2)" }], "2026-11-30T10:00:00Z", late), {
      kind: "expired",
      lastDate: "2026-12-01",
    });
    assert.equal(assessDates([{ field: "datas_ida_text", leg: "outbound", text: "Dez 2026: 02 (2)" }], "2026-11-30T10:00:00Z", late).kind, "ready");
  });

  test("a search older than a week is stale", () => {
    const dates = [{ field: "datas_ida_text", leg: "outbound" as const, text: "Jan 2027: 10 (2)" }];
    assert.equal(assessDates(dates, "2026-11-24T13:00:00Z", now).kind, "ready");
    const stale = assessDates(dates, "2026-11-24T11:00:00Z", now);
    assert.deepEqual(stale.kind === "check" && stale.reasons, ["stale_search"]);
  });
});
