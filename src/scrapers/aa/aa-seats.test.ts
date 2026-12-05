import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import type { Page } from "playwright";
import { FIXTURES_DIR } from "../../core/paths.ts";

process.env.AA_SEARCH_INTERVAL_MS = "1";
const { buildAaReport, countAaSeats } = await import("./aa.scraper.ts");

type CalendarBody = { passengers: { count: number }[]; slices: { departureDate: string }[] };

const recorded = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "aa-calendar-by-passengers.json"), "utf8")) as {
  byPassengers: Record<string, unknown>;
};

// The recorded month moved two months ahead, so its days never fall in the past.
const month = (() => {
  const date = new Date();
  date.setMonth(date.getMonth() + 2, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
})();

function fakePage(answer: (passengers: number) => { status: number; text: string } = recordedAnswer) {
  const asked: { passengers: number; date: string }[] = [];
  const page = {
    evaluate: async (_fn: unknown, body: CalendarBody) => {
      const passengers = body.passengers[0]!.count;
      asked.push({ passengers, date: body.slices[0]!.departureDate });
      return answer(passengers);
    },
    waitForTimeout: async () => {},
  };
  return { page: page as unknown as Page, asked };
}

function recordedAnswer(passengers: number) {
  const body = recorded.byPassengers[String(passengers)] ?? { error: "309", calendarMonths: [] };
  return { status: 200, text: JSON.stringify(body).replaceAll("2026-11-", `${month}-`) };
}

const params = { origin: "AUH", destination: "CDG", cabin: "business" as const, maxStops: null, passengers: 1 };
const oneAdult = [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map((day) => ({ date: `${month}-${day}`, miles: 42500 }));

describe("AA seat count", () => {
  test("gives each day the most adults that still found it", async () => {
    const { page, asked } = fakePage();

    const { seats, failedMonths, stopped } = await countAaSeats(page, params, oneAdult);

    assert.deepEqual(failedMonths, []);
    assert.equal(stopped, false);
    assert.equal(seats.get(`${month}-20`), 1);
    assert.equal(seats.get(`${month}-22`), 2);
    assert.equal(seats.get(`${month}-25`), 3);
    assert.equal(seats.get(`${month}-23`), 4);
    assert.deepEqual(asked.map((call) => call.passengers), [2, 3, 4, 5]);
  });

  test("does not count a day that only comes back pricier", async () => {
    const { page } = fakePage((passengers) => {
      const answer = recordedAnswer(passengers);
      return passengers === 2 ? { ...answer, text: answer.text.replaceAll("42500", "85000") } : answer;
    });

    const { seats } = await countAaSeats(page, params, oneAdult);

    assert.ok([...seats.values()].every((count) => count === 1));
  });

  test("keeps the count found so far and names the month that failed", async () => {
    const { page } = fakePage((passengers) => (passengers === 3 ? { status: 500, text: "" } : recordedAnswer(passengers)));

    const { seats, failedMonths } = await countAaSeats(page, params, oneAdult);

    assert.equal(seats.get(`${month}-23`), 2);
    assert.equal(failedMonths.length, 1);
    assert.match(failedMonths[0]!.error, /contando 3 assentos/);
  });

  test("a month answered without its weeks fails instead of counting as empty", async () => {
    const withoutWeeks = (passengers: number) => {
      const answer = recordedAnswer(passengers);
      if (passengers !== 2) return answer;
      const body = JSON.parse(answer.text) as { calendarMonths: Record<string, unknown>[] };
      delete body.calendarMonths[0]!.weeks;
      return { status: 200, text: JSON.stringify(body) };
    };
    const { page } = fakePage(withoutWeeks);

    const { seats, failedMonths } = await countAaSeats(page, params, oneAdult);

    assert.equal(seats.get(`${month}-23`), 1);
    assert.equal(failedMonths.length, 1);
    assert.match(failedMonths[0]!.error, /sem o campo "weeks"/);
  });

  test("writes the seats in the alert's date format", () => {
    const seats = new Map([
      [`${month}-23`, 4],
      [`${month}-20`, 1],
    ]);
    const report = buildAaReport(
      [
        { date: `${month}-20`, miles: 42500 },
        { date: `${month}-23`, miles: 42500 },
      ],
      null,
      undefined,
      seats,
    );

    assert.match(report.text, /: 20 \(1\), 23 \(4\)$/);
  });
});
