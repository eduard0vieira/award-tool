import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createTestDatabase } from "../db/test-database.ts";
import type { PrismaService } from "../db/prisma.service.ts";
import { JobStore } from "../jobs/job-store.service.ts";
import { SearchFeed } from "./search-feed.service.ts";
import { requestDifferences, SearchHistory, sectionSummaries } from "./search-history.service.ts";

const row = (id: string, status: string, createdAt = new Date()) => ({
  id,
  source: "smiles",
  origin: "GRU",
  destination: "CUN",
  requestKey: "k",
  request: "{}",
  status,
  result: '{"legs":[]}',
  createdAt,
});

describe("search history on startup", () => {
  test("marks searches cut by a restart as errors and drops old results", async () => {
    const { prisma, cleanup } = createTestDatabase();
    try {
      await prisma.search.createMany({
        data: [row("running", "running"), row("queued", "queued"), row("old", "done", new Date("2020-01-01")), row("new", "done")],
      });
      const jobs = new JobStore();
      await new SearchHistory(prisma as unknown as PrismaService, jobs, new SearchFeed(jobs)).onModuleInit();

      const byId = new Map((await prisma.search.findMany()).map((r) => [r.id, r]));
      for (const id of ["running", "queued"]) {
        assert.equal(byId.get(id)!.status, "error");
        assert.match(byId.get(id)!.error!, /reiniciou/);
      }
      assert.equal(byId.get("old")!.result, null);
      assert.equal(byId.get("old")!.status, "done");
      assert.equal(byId.get("new")!.result, '{"legs":[]}');
    } finally {
      await cleanup();
    }
  });
});

describe("previous search of a pair", () => {
  test("finds the last finished search of the same source and pair from another card", async () => {
    const { prisma, cleanup } = createTestDatabase();
    const result = (min: number) =>
      JSON.stringify({ legs: [{ label: "GRU → CUN", sections: [{ label: "Econômica", min, max: min, days: [{}, {}] }] }], notices: [] });
    try {
      await prisma.search.createMany({
        data: [
          { ...row("older", "done", new Date("2026-12-01T10:00:00Z")), result: result(90) },
          { ...row("failed", "error", new Date("2026-12-02T10:00:00Z")), result: null },
          { ...row("other-pair", "done", new Date("2026-12-02T11:00:00Z")), destination: "MIA", result: result(50) },
          { ...row("same-card", "done", new Date("2026-12-02T12:00:00Z")), groupId: "card", result: result(70) },
          { ...row("guided", "done", new Date("2026-12-02T13:00:00Z")), request: '{"guided":true}', result: result(60) },
          { ...row("current", "done", new Date("2026-12-03T10:00:00Z")), groupId: "card", result: result(80) },
        ],
      });
      const jobs = new JobStore();
      const history = new SearchHistory(prisma as unknown as PrismaService, jobs, new SearchFeed(jobs));

      const { previous } = await history.previous("current");
      assert.equal(previous!.id, "older");
      assert.deepEqual(previous!.differences, []);
      assert.deepEqual(previous!.sections, [{ label: "Econômica", min: 90, max: 90, days: 2 }]);
      assert.deepEqual(await history.previous("older"), { previous: null });
    } finally {
      await cleanup();
    }
  });
});

describe("request differences", () => {
  test("names every key a seats aero request changed", () => {
    const current = { origin: "GRU", destination: "FCO", cabin: "business", programs: ["aeroplan", "united"], carrier: null, connections: false, ceiling: 90000, maxAgeHours: 48 };
    const other = { ...current, programs: ["aeroplan"], ceiling: 120000 };
    assert.deepEqual(requestDifferences(current, other), ["programs", "ceiling"]);
    assert.deepEqual(requestDifferences(current, { ...current }), []);
  });
});

describe("section summaries", () => {
  const section = (label: string, min: number | null) => ({ label, min, max: min, days: min === null ? [] : [{}] });

  test("reads the report shape and the single-section shape", () => {
    assert.deepEqual(sectionSummaries({ report: { sections: [section("Executiva", 70)] }, notices: [] }), [{ label: "Executiva", min: 70, max: 70, days: 1 }]);
    assert.deepEqual(sectionSummaries({ section: section("Executiva", null) }), [{ label: "Executiva", min: null, max: null, days: 0 }]);
  });

  test("reads the tap report by cabin", () => {
    const reason = "Nenhuma data da TAP no AwardTool.";
    const empty = { min: null, max: null, days: [], text: reason, emptyReason: reason };
    assert.deepEqual(sectionSummaries({ report: { business: { min: 80, max: 95, days: [{}, {}], text: "Mar 2027: 03, 10" }, economy: empty }, appliedCeilings: {} }), [
      { label: "Executiva", min: 80, max: 95, days: 2 },
      { label: "Econômica", min: null, max: null, days: 0, emptyReason: reason },
    ]);
  });

  test("names the leg when there is more than one", () => {
    const legs = [
      { label: "Ida", sections: [section("Econômica", 40)] },
      { label: "Volta", sections: [section("Econômica", 45)] },
    ];
    assert.deepEqual(
      sectionSummaries({ legs })?.map((summary) => summary.label),
      ["Ida Econômica", "Volta Econômica"],
    );
  });

  test("keeps why an empty section is empty, also from searches stored before emptyReason", () => {
    const reason = "Nenhuma disponibilidade até 90,5K (maior teto preenchido) nesse período.";
    const old = { label: "Conforto", colorClass: "cabin-premium", min: null, max: null, days: [], text: reason };
    const current = { ...old, label: "Executiva", colorClass: "cabin-business", emptyReason: reason };
    const plain = { ...old, label: "Econômica", colorClass: "cabin-economy", text: "" };
    assert.deepEqual(sectionSummaries({ legs: [{ label: "GRU → MIA", sections: [old, current, plain] }], notices: [] }), [
      { label: "Conforto", min: null, max: null, days: 0, emptyReason: reason },
      { label: "Executiva", min: null, max: null, days: 0, emptyReason: reason },
      { label: "Econômica", min: null, max: null, days: 0 },
    ]);
  });

  test("returns null for a shape it does not know", () => {
    assert.equal(sectionSummaries({ google: [] }), null);
  });
});
