import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { partialNoticeOf, sweepDates } from "./tap-miles.source.ts";

describe("TAP Miles&Go source", () => {
  test("sweeps from tomorrow by default, across the year turn", () => {
    assert.deepEqual(sweepDates("2026-12-30", undefined, 3), ["2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  test("sweeps from the chosen day and refuses one already gone", () => {
    assert.deepEqual(sweepDates("2026-12-06", "2027-03-14", 2), ["2027-03-14", "2027-03-15"]);
    assert.throws(() => sweepDates("2026-12-06", "2026-12-06", 2), /já passou; escolha a partir de 2026-12-07/);
  });

  test("a complete sweep has no partial notice", () => {
    assert.equal(partialNoticeOf({ days: new Map(), failedDays: [], refused: null, stopped: false }), undefined);
  });

  test("a refusal says so and from which day the rest is missing", () => {
    const notice = partialNoticeOf({
      days: new Map(),
      failedDays: [
        { date: "2027-04-02", error: "bloqueio do firewall da TAP (HTTP 429)" },
        { date: "2027-04-03", error: "bloqueio do firewall da TAP (HTTP 429)" },
      ],
      refused: "bloqueio do firewall da TAP (HTTP 429)",
      stopped: false,
    });
    assert.equal(
      notice,
      "Cobertura parcial: TAP recusou as consultas (bloqueio do firewall da TAP (HTTP 429)); " +
        "2 dia(s) não consultados, a partir de 2027-04-02 (bloqueio do firewall da TAP (HTTP 429)).",
    );
  });
});
