import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import type { Page } from "playwright";
import { FIXTURES_DIR } from "../../core/paths.ts";

const { detailDays } = await import("./iberia.scraper.ts");

const route = { origin: "GRU", destination: "FCO", passengers: 1 };
const connection = fs.readFileSync(path.join(FIXTURES_DIR, "iberia-availability-gru-fco-connection.json"), "utf8");

// Logged in, the search open and the page's own call carrying a bearer; each
// availability call answers with `reply(callNumber)`.
function fakePage(reply: (call: number) => string) {
  let current = "about:blank";
  let calls = 0;
  let visits = 0;
  const listeners: ((request: unknown) => void)[] = [];
  const page = {
    on: (_event: string, listener: (request: unknown) => void) => listeners.push(listener),
    goto: async (url: string) => {
      visits++;
      current = /login\.iberia\.com/.test(url) ? "https://www.iberia.com/br/" : `${url.split("#")[0]}#!/availability`;
      for (const listener of listeners) {
        listener({ url: () => "https://ibisservices.iberia.com/api/sse-rpa/rs/v1/availability", headers: () => ({ authorization: "Bearer test" }) });
      }
    },
    url: () => current,
    waitForTimeout: async () => {},
    evaluate: async () => ({ status: 200, text: reply(++calls) }),
  };
  return { page: page as unknown as Page, calls: () => calls, visits: () => visits };
}

describe("Iberia detail", () => {
  test("stops at an unreadable answer without retrying, and says the format changed", async () => {
    const broken = JSON.parse(connection) as { originDestinations: { slices: { segments: { offers: Record<string, unknown>[] }[] }[] }[] };
    delete broken.originDestinations[0]!.slices[0]!.segments[0]!.offers[0]!.bookingClass;
    const { page, calls, visits } = fakePage((call) => (call === 2 ? JSON.stringify(broken) : connection));
    const dates = ["2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15"];

    const { flights, failedDays } = await detailDays(page, route, dates);

    assert.equal(calls(), 2);
    assert.equal(visits(), 2);
    assert.ok(flights.length > 0);
    assert.deepEqual(failedDays.map((day) => day.date), ["2026-12-13", "2026-12-14", "2026-12-15"]);
    assert.match(failedDays[0]!.error, /'bookingClass'/);
    assert.match(failedDays[1]!.error, /formato da resposta da Iberia mudou em 2026-12-13/);
    assert.ok(failedDays.every((day) => !/bloqueadas/.test(day.error)));
  });
});
