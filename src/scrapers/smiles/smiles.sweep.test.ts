import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import type { Page } from "playwright";
import { FIXTURES_DIR } from "../../core/paths.ts";

process.env.SMILES_SEARCH_INTERVAL_MS = "1";
process.env.SMILES_MAX_INTERVAL_MS = "4";
process.env.SMILES_PARALLEL = "1";
process.env.SMILES_BLOCK_RECHECK_MS = "30";
process.env.SMILES_MAX_BLOCK_WAIT_MS = "200";
process.env.SMILES_SEARCH_TIMEOUT_MS = "20";
process.env.SMILES_TRANSIENT_RETRY_MS = "1";
const { searchSmilesYear } = await import("./smiles.scraper.ts");

const fixture = (name: string) => fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");
const partnerDay = { status: 200, text: fixture("smiles-real-congener.json") };
const blocked = { status: 406, text: fixture("smiles-406-budget.json") };
const serverError = { status: 500, text: "{}" };
const backendCrash = { status: 452, text: fixture("smiles-452-flightlist.json") };

type Reply = { status: number; text: string } | "hang" | "refused";

// Answers each search call from `script(callNumber, date)`.
function fakePage(script: (call: number, date: string) => Reply) {
  let calls = 0;
  const asked: string[] = [];
  const page = {
    evaluate: async (_fn: unknown, { url }: { url: string }) => {
      const date = new URL(url).searchParams.get("departureDate")!;
      asked.push(date);
      const reply = script(++calls, date);
      if (reply === "refused") throw new Error("page.evaluate: TypeError: Failed to fetch");
      return reply === "hang" ? new Promise(() => {}) : reply;
    },
    url: () => "https://api-air-flightsearch-prd.smiles.com.br/",
    goto: async () => ({ status: () => 403 }),
    waitForTimeout: async () => {},
    context: () => ({ clearCookies: async () => {} }),
  };
  return { page: page as unknown as Page, asked };
}

function tomorrowPlus(days: number): string {
  const date = new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1 + days);
  return date.toISOString().slice(0, 10);
}

const tenDays = { from: tomorrowPlus(0), until: tomorrowPlus(9) };

// GOL's own answer, re-dated: the calendar lists the 3 days on each side of the asked one.
function calendarDay(date: string): Reply {
  const body = JSON.parse(fixture("smiles-real.json"));
  body.hasCongener = false;
  body.requestedFlightSegmentList[0].calendarDayList = [-3, -2, -1, 1, 2, 3].map((offset) => {
    const day = new Date(`${date}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + offset);
    return { date: day.toISOString().slice(0, 10), miles: 50000, fare: { type: "SMILES_CLUB" } };
  });
  return { status: 200, text: JSON.stringify(body) };
}

describe("Smiles sweep on a route with calendar", () => {
  test("probes the end of a period the weekly samples' calendars do not reach", async () => {
    const { page, asked } = fakePage((_call, date) => calendarDay(date));
    const period = { from: tomorrowPlus(0), until: tomorrowPlus(25) };

    const result = await searchSmilesYear(page, { origin: "CAL", destination: "CAM" }, {}, () => {}, () => {}, () => false, period);

    const covered = new Set(result.days.map((day) => day.date));
    for (let offset = 0; offset <= 25; offset++) assert.ok(covered.has(tomorrowPlus(offset)), `day ${offset} not detailed`);
    assert.equal(new Set(asked).size, asked.length);
  });
});

describe("Smiles sweep on a route without calendar", () => {
  test("waits out a 406 and resumes on the same day", async () => {
    const { page, asked } = fakePage((call) => (call === 4 || call === 5 ? blocked : partnerDay));
    const logs: string[] = [];

    const result = await searchSmilesYear(page, { origin: "AAA", destination: "BBB" }, {}, (m) => logs.push(m), () => {}, () => false, tenDays);

    assert.equal(result.days.length, 10);
    assert.deepEqual(result.failedDays, []);
    assert.deepEqual(result.gaps, []);
    assert.equal(asked[3], asked[4]);
    assert.equal(asked[4], asked[5]);
    assert.ok(logs.some((m) => m.includes("(HTTP 406). Nova tentativa")));
  });

  test("slows down after a 406 and speeds up again after a clean run", async () => {
    const { page } = fakePage((call) => (call === 2 ? blocked : partnerDay));
    const logs: string[] = [];
    const fortyDays = { from: tomorrowPlus(0), until: tomorrowPlus(39) };

    const result = await searchSmilesYear(page, { origin: "QQQ", destination: "RRR" }, {}, (m) => logs.push(m), () => {}, () => false, fortyDays);

    assert.equal(result.days.length, 40);
    const slowedAt = logs.findIndex((m) => m.startsWith("Smiles: ritmo reduzido para 1 consulta a cada"));
    const spedUpAt = logs.findIndex((m) => m.includes("consultas sem bloqueio. Ritmo aumentado"));
    assert.ok(slowedAt >= 0);
    assert.ok(spedUpAt > slowedAt);
  });

  test("retries a day their backend crashed on", async () => {
    const { page, asked } = fakePage((call) => (call === 3 || call === 4 ? backendCrash : partnerDay));

    const result = await searchSmilesYear(page, { origin: "KKK", destination: "LLL" }, {}, () => {}, () => {}, () => false, tenDays);

    assert.equal(result.days.length, 10);
    assert.deepEqual(result.failedDays, []);
    assert.equal(asked[2], asked[4]);
  });

  test("stops the day-by-day fill after consecutive failures", async () => {
    const { page, asked } = fakePage((call) => (call <= 2 ? partnerDay : serverError));

    const result = await searchSmilesYear(page, { origin: "CCC", destination: "DDD" }, {}, () => {}, () => {}, () => false, tenDays);

    assert.equal(result.failedDays.length, 3);
    assert.equal(asked.length, 5);
    assert.ok(result.gaps.some((gap) => gap.includes("varredura interrompida; 5 dia(s)")));
  });

  test("turns a call that never answers into a failed day", async () => {
    const { page } = fakePage((call) => (call <= 2 ? partnerDay : "hang"));

    const result = await searchSmilesYear(page, { origin: "III", destination: "JJJ" }, {}, () => {}, () => {}, () => false, tenDays);

    assert.equal(result.failedDays.length, 3);
    assert.match(result.failedDays[0]!.error, /sem resposta/);
  });

  test("reports a cancel during the block wait as a cancel", async () => {
    let stop = false;
    const { page } = fakePage((call) => {
      if (call >= 3) {
        stop = true;
        return blocked;
      }
      return partnerDay;
    });

    const result = await searchSmilesYear(page, { origin: "EEE", destination: "FFF" }, {}, () => {}, () => {}, () => stop, tenDays);

    assert.equal(result.gaps.length, 1);
    assert.match(result.gaps[0]!, /cancelada durante a espera do bloqueio/);
  });

  test("gives up on a block that outlasts the wait limit", async () => {
    const { page } = fakePage((call) => (call <= 2 ? partnerDay : blocked));

    const result = await searchSmilesYear(page, { origin: "GGG", destination: "HHH" }, {}, () => {}, () => {}, () => false, tenDays);

    assert.equal(result.days.length, 2);
    assert.deepEqual(result.failedDays, []);
    assert.equal(result.gaps.length, 1);
    assert.match(result.gaps[0]!, /bloqueio por IP do Smiles \(HTTP 406\) além/);
  });
});

describe("Smiles sweep with two calls in flight", () => {
  // Answers after a few ms, counting how many calls are open at once.
  function slowPage(script: (call: number) => { status: number; text: string }) {
    let calls = 0;
    let open = 0;
    let mostOpen = 0;
    const asked: string[] = [];
    const page = {
      evaluate: async (_fn: unknown, { url }: { url: string }) => {
        asked.push(new URL(url).searchParams.get("departureDate")!);
        const reply = script(++calls);
        mostOpen = Math.max(mostOpen, ++open);
        await new Promise((resolve) => setTimeout(resolve, 15));
        open--;
        return reply;
      },
      goto: async () => ({ status: () => 403 }),
      waitForTimeout: async () => {},
      context: () => ({ clearCookies: async () => {} }),
    };
    return { page: page as unknown as Page, asked, mostOpen: () => mostOpen };
  }

  test("asks every day once, never more than two at a time", async () => {
    process.env.SMILES_PARALLEL = "2";
    try {
      const { page, asked, mostOpen } = slowPage(() => partnerDay);
      const result = await searchSmilesYear(page, { origin: "MMM", destination: "NNN" }, {}, () => {}, () => {}, () => false, tenDays);
      assert.equal(result.days.length, 10);
      assert.deepEqual(result.failedDays, []);
      assert.equal(new Set(asked).size, 10);
      assert.equal(asked.length, 10);
      assert.equal(mostOpen(), 2);
    } finally {
      process.env.SMILES_PARALLEL = "1";
    }
  });

  test("both calls wait out the same 406 and the sweep resumes", async () => {
    process.env.SMILES_PARALLEL = "2";
    try {
      const { page } = slowPage((call) => (call === 4 || call === 5 ? blocked : partnerDay));
      const result = await searchSmilesYear(page, { origin: "OOO", destination: "PPP" }, {}, () => {}, () => {}, () => false, tenDays);
      assert.equal(result.days.length, 10);
      assert.deepEqual(result.gaps, []);
    } finally {
      process.env.SMILES_PARALLEL = "1";
    }
  });
});

describe("Smiles guided sweep", () => {
  test("details only the guided days inside the period, with no sampling", async () => {
    const { page, asked } = fakePage(() => partnerDay);
    const guided = [tomorrowPlus(2), tomorrowPlus(5), tomorrowPlus(30)];

    const result = await searchSmilesYear(page, { origin: "GDA", destination: "GDB" }, { business: 300000 }, () => {}, () => {}, () => false, tenDays, guided);

    assert.deepEqual(asked, guided.slice(0, 2));
    assert.equal(result.days.length, 2);
    assert.deepEqual(result.gaps, []);
  });

  test("keeps the guided days that came when a 406 does not pass", async () => {
    const { page } = fakePage((call) => (call === 1 ? partnerDay : blocked));

    const result = await searchSmilesYear(page, { origin: "GDC", destination: "GDD" }, { business: 300000 }, () => {}, () => {}, () => false, tenDays, [tomorrowPlus(1), tomorrowPlus(3)]);

    assert.equal(result.days.length, 1);
    assert.match(result.gaps[0]!, /busca interrompida após 1 dia/);
  });
});

describe("Smiles partner flights", () => {
  const golDay = { status: 200, text: fixture("smiles-real-gol-with-partners.json") };
  const partnersDay = { status: 200, text: fixture("smiles-real-partners.json") };

  test("asks for the partners when GOL's answer says they fly, and keeps both", async () => {
    const asked: string[] = [];
    const page = {
      evaluate: async (_fn: unknown, { url }: { url: string }) => {
        const params = new URL(url).searchParams;
        asked.push(`${params.get("departureDate")} ${params.get("forceCongener")}`);
        return params.get("forceCongener") === "true" ? partnersDay : golDay;
      },
      goto: async () => ({ status: () => 403 }),
      waitForTimeout: async () => {},
      context: () => ({ clearCookies: async () => {} }),
    } as unknown as Page;
    const day = tomorrowPlus(4);

    const result = await searchSmilesYear(page, { origin: "PTA", destination: "PTB" }, { business: 300000 }, () => {}, () => {}, () => false, tenDays, [day]);

    assert.deepEqual(asked, [`${day} false`, `${day} true`]);
    const business = result.days[0]!.flights.filter((flight) => flight.cabin === "business");
    assert.equal(Math.min(...business.map((flight) => flight.miles)), 192100);
    assert.ok(business.some((flight) => flight.detail.operatingCarriers?.every((carrier) => carrier.code === "AA")));
    assert.ok(result.days[0]!.flights.some((flight) => flight.detail.operatingCarriers?.some((carrier) => carrier.code === "G3")));
  });

  test("says the calendar hides partner days when a sample has a partner under the ceiling and GOL above", async () => {
    const page = {
      evaluate: async (_fn: unknown, { url }: { url: string }) =>
        new URL(url).searchParams.get("forceCongener") === "true" ? partnersDay : golDay,
      goto: async () => ({ status: () => 403 }),
      waitForTimeout: async () => {},
      context: () => ({ clearCookies: async () => {} }),
    } as unknown as Page;

    const result = await searchSmilesYear(page, { origin: "PTE", destination: "PTF" }, { business: 200000 }, () => {}, () => {}, () => false, tenDays);

    assert.ok(result.gaps.some((gap) => gap.includes("parceira a 81,2K dentro do teto e GOL acima dele")));
  });

  test("a partner-only answer needs no second call", async () => {
    const { page, asked } = fakePage(() => partnerDay);
    await searchSmilesYear(page, { origin: "PTC", destination: "PTD" }, { business: 300000 }, () => {}, () => {}, () => false, tenDays, [tomorrowPlus(4)]);
    assert.equal(asked.length, 1);
  });
});

describe("Smiles call refused by the browser", () => {
  test("reopens the session and keeps the day when the retry passes", async () => {
    const day = tomorrowPlus(4);
    const { page, asked } = fakePage((call) => (call === 1 ? "refused" : partnerDay));
    const logs: string[] = [];

    const result = await searchSmilesYear(page, { origin: "RFA", destination: "RFB" }, { business: 300000 }, (m) => logs.push(m), () => {}, () => false, tenDays, [day]);

    assert.deepEqual(asked, [day, day]);
    assert.equal(result.days.length, 1);
    assert.deepEqual(result.failedDays, []);
    assert.ok(logs.some((m) => m.includes("recusada pelo navegador (aba em https://api-air-flightsearch-prd")));
  });

  test("fails the day naming the tab when the retry is refused too", async () => {
    const day = tomorrowPlus(4);
    const { page, asked } = fakePage(() => "refused");

    const result = await searchSmilesYear(page, { origin: "RFC", destination: "RFD" }, { business: 300000 }, () => {}, () => {}, () => false, tenDays, [day]);

    assert.equal(asked.length, 2);
    assert.equal(result.failedDays.length, 1);
    assert.match(result.failedDays[0]!.error, /mesmo após reabrir a sessão \(aba em https:/);
  });
});
