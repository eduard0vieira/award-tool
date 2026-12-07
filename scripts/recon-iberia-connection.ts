import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../src/core/paths.ts";
import type { Page } from "playwright";
import {
  logIn,
  openResultsPage,
  searchIberiaYear,
  startIberiaSession,
} from "../src/scrapers/iberia/iberia.scraper.ts";

// Does Iberia sell a connection the calendar grid does not price? The grid
// answers empty for GRU→FCO while GRU→MAD and MAD→FCO both have awards
// (2026-12-05). This finds a day with GRU→MAD and MAD→FCO the day after, opens
// GRU→FCO on the site and records every ibisservices answer plus what the screen
// shows, to see whether the connection comes back with seats and a price.
//
// With a date it skips the calendars and opens that day; then it picks economy
// and the first fare on each leg and presses Continuar, recording every
// iberia.com call, since the results screen shows no Avios until a fare is
// picked. Nothing is booked. The login does not outlive the window (session
// cookies), so it logs in from .env, or with those blank waits for a person.
//
// Usage: npx tsx scripts/recon-iberia-connection.ts GRU MAD FCO [2026-12-12]

const [origin = "GRU", hub = "MAD", destination = "FCO", fixedDate] = process.argv.slice(2);
const OUT_DIR = path.join(ROOT_DIR, "data", "recon", `iberia-connection-${origin}-${hub}-${destination}`);
fs.mkdirSync(OUT_DIR, { recursive: true });
const log = (message: string) => console.log(message);

function nextDay(date: string): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

async function waitForLogin(page: Page) {
  await page
    .goto("https://login.iberia.com/IDY_LoginPage?market=BRpt", { waitUntil: "domcontentloaded", timeout: 60_000 })
    .catch((error: Error) => {
      if (!/ERR_ABORTED/.test(error.message)) throw error;
    });
  await page.waitForTimeout(4000);
  const deadline = Date.now() + 10 * 60_000;
  if (/login\.iberia\.com/.test(page.url())) {
    if (process.env.IBERIA_EMAIL && process.env.IBERIA_PASSWORD) await logIn(page, log);
    else log("Sessão caiu: faça o login na janela do bot (até 10 min).");
  }
  while (/login\.iberia\.com/.test(page.url())) {
    if (Date.now() > deadline) throw new Error("login não feito em 10 min");
    await page.waitForTimeout(3000);
  }
  log("logado.");
}

async function snapshot(page: Page, name: string) {
  const text = await page.evaluate(() => document.body.innerText);
  fs.writeFileSync(path.join(OUT_DIR, `screen-${name}.txt`), text);
  await page.screenshot({ path: path.join(OUT_DIR, `screen-${name}.png`), fullPage: true });
  const priced = text.split("\n").filter((line) => /avios|\d{1,3}[.,]\d{3}|R\$|BRL|USD|EUR/i.test(line)).slice(0, 30);
  log(`[${name}] ${page.url().slice(0, 90)}\n${priced.join("\n")}`);
}

async function clickText(page: Page, text: RegExp, which: "first" | "last"): Promise<string | null> {
  const targets = await page.evaluate((source) => {
    const pattern = new RegExp(source);
    return [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((node) => pattern.test(node.innerText ?? "") && node.getBoundingClientRect().width > 40 && node.offsetParent !== null)
      .filter((node, _, all) => !all.some((other) => other !== node && node.contains(other)))
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return { label: node.innerText.trim().slice(0, 50), x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 + window.scrollY };
      });
  }, text.source);
  const target = which === "first" ? targets[0] : targets.at(-1);
  if (!target) return null;
  await page.evaluate((y) => window.scrollTo(0, y - 300), target.y);
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.mouse.click(target.x, target.y - scrollY);
  return `${target.label} (${targets.length} na tela)`;
}

const session = await startIberiaSession(false);
const { page } = session;
try {
  let pick: { date: string };
  if (fixedDate) {
    pick = { date: fixedDate };
  } else {
    const first = await searchIberiaYear(page, { origin, destination: hub, passengers: 1 }, log);
    const second = await searchIberiaYear(page, { origin: hub, destination, passengers: 1 }, log);
    if (first.kind === "error" || second.kind === "error") throw new Error("calendário com erro");
    const firstDays = first.kind === "no_availability" ? [] : first.days;
    const secondDays = new Map((second.kind === "no_availability" ? [] : second.days).map((day) => [day.date, day.avios]));
    const pairs = firstDays.filter((day) => secondDays.has(nextDay(day.date)));
    log(`${origin}→${hub}: ${firstDays.length} dias; ${hub}→${destination}: ${secondDays.size} dias; pares D/D+1: ${pairs.length}`);
    const found = pairs[Math.min(5, pairs.length - 1)];
    if (!found) throw new Error("nenhum par de dias");
    log(`dia escolhido ${found.date}: ${origin}→${hub} ${found.avios} Avios, ${hub}→${destination} em ${nextDay(found.date)} ${secondDays.get(nextDay(found.date))} Avios`);
    pick = found;
  }

  let seq = 0;
  page.on("requestfinished", async (request) => {
    if (!["xhr", "fetch"].includes(request.resourceType())) return;
    if (!/iberia\.com/.test(new URL(request.url()).hostname)) return;
    const response = await request.response();
    const body = (await response?.text().catch(() => "")) ?? "";
    const id = String(++seq).padStart(3, "0");
    const url = new URL(request.url());
    const route = `${url.hostname}${url.pathname.replace(/\/members\/\d+/, "/members/[número]")}`;
    log(`${id} ${request.method()} ${response?.status()} ${body.length}B ${route}`);
    fs.writeFileSync(path.join(OUT_DIR, `${id}.json`), JSON.stringify({ route, postData: request.postData(), status: response?.status(), body }, null, 2));
  });

  await waitForLogin(page);
  await openResultsPage(page, { origin, destination, passengers: 1 }, pick.date, log);
  await page.waitForTimeout(15_000);
  await snapshot(page, "results");

  // A connection picks a cabin and then a fare per leg; the price only shows
  // after the fare (2026-12-05). Nothing here books: the flow stops before the
  // passenger form is filled.
  const steps: [string, RegExp, "first" | "last"][] = [
    ["cabin-leg1", /^\s*(Económica|Economy)\s*$/, "first"],
    ["fare-leg1", /^\s*(Comfort|Basic|Classic|Optima|Flexible?|Light)[^\n]{0,40}$/, "first"],
    ["cabin-leg2", /^\s*(Económica|Economy)\s*$/, "last"],
    ["fare-leg2", /^\s*(Comfort|Basic|Classic|Optima|Flexible?|Light)[^\n]{0,40}$/, "last"],
    ["continue", /^\s*(Continuar|Continue)\s*$/, "first"],
  ];
  for (const [name, text, which] of steps) {
    const clicked = await clickText(page, text, which);
    log(`${name}: ${clicked ?? "nada para clicar"}`);
    if (!clicked) continue;
    await page.waitForTimeout(8_000);
    await snapshot(page, name);
  }
  log("janela aberta por 3 min para olhar a tela.");
  await page.waitForTimeout(180_000);
} finally {
  await session.context.close().catch(() => {});
}
