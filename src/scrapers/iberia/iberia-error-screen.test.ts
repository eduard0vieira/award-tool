import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Page } from "playwright";

process.env.IBERIA_ERROR_PAUSE_MS = "5";
const { openResultsPage } = await import("./iberia.scraper.ts");

const route = { origin: "GRU", destination: "MAD", passengers: 1 };

// Lands on the URL each visit gets: the error screen first, then whatever `screens` says next.
function fakePage(screens: string[]) {
  let current = "about:blank";
  let visits = 0;
  const page = {
    goto: async (url: string) => {
      const screen = screens[Math.min(visits++, screens.length - 1)]!;
      current = `${url.split("#")[0]}#!/${screen}`;
    },
    url: () => current,
    waitForTimeout: async () => {},
  };
  return { page: page as unknown as Page, visits: () => visits };
}

describe("Iberia error screen", () => {
  test("waits and opens the search again before giving up", async () => {
    const { page, visits } = fakePage(["ibbkerror", "availability"]);
    const notices: string[] = [];

    await openResultsPage(page, route, "2027-02-10", () => {}, (m) => notices.push(m));

    assert.equal(visits(), 2);
    assert.match(page.url(), /#!\/availability$/);
    assert.ok(notices.some((m) => m.includes("Nova tentativa em")));
  });

  test("fails when the second try lands on the error screen again", async () => {
    const { page } = fakePage(["ibbkerror"]);

    await assert.rejects(openResultsPage(page, route, "2027-02-10", () => {}), /tela de erro "não podemos mostrar os voos" persiste/);
  });

});
