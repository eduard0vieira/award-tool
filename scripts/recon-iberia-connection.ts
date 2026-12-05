import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../src/core/paths.ts";
import {
  ensureLoggedIn,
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
// With a date it skips the calendars and opens that day; then it clicks the
// first itinerary's Económica on each leg (a selection, nothing is booked) and records what that
// asks, since the results screen shows no Avios until a cabin is picked.
//
// Usage: AA_CHROME_PROFILE=/tmp/x AA_CDP_PORT=9334 npx tsx scripts/recon-iberia-connection.ts GRU MAD FCO [2026-12-12]

const [origin = "GRU", hub = "MAD", destination = "FCO", fixedDate] = process.argv.slice(2);
const OUT_DIR = path.join(ROOT_DIR, "data", "recon", `iberia-connection-${origin}-${hub}-${destination}`);
fs.mkdirSync(OUT_DIR, { recursive: true });
const log = (message: string) => console.log(message);

function nextDay(date: string): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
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
    if (!/ibisservices\.iberia\.com/.test(request.url())) return;
    const response = await request.response();
    const body = (await response?.text().catch(() => "")) ?? "";
    const id = String(++seq).padStart(3, "0");
    const route = new URL(request.url()).pathname.replace(/\/members\/\d+/, "/members/[número]");
    log(`${id} ${request.method()} ${response?.status()} ${body.length}B ${route}`);
    fs.writeFileSync(path.join(OUT_DIR, `${id}.json`), JSON.stringify({ route, postData: request.postData(), status: response?.status(), body }, null, 2));
  });

  await ensureLoggedIn(page, log);
  await openResultsPage(page, { origin, destination, passengers: 1 }, pick.date, log);
  await page.waitForTimeout(15_000);
  log(`tela: ${page.url().slice(0, 100)}`);
  const text = await page.evaluate(() => document.body.innerText);
  fs.writeFileSync(path.join(OUT_DIR, "screen.txt"), text);
  await page.screenshot({ path: path.join(OUT_DIR, "screen.png"), fullPage: true });
  const aviosLines = text.split("\n").filter((line) => /avios|\d{2}[.,]\d{3}/i.test(line)).slice(0, 40);
  log(`linhas com Avios na tela:\n${aviosLines.join("\n")}`);

  // A connection picks a cabin per leg; the first itinerary's two legs both
  // offer Económica on the day this was written for.
  fs.writeFileSync(path.join(OUT_DIR, "page.html"), await page.content());
  const tiles = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((node) => /^\s*(Económica|Economy)\s*$/.test(node.textContent ?? "") && node.getBoundingClientRect().width > 40)
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return { tag: node.tagName, cls: node.className.toString().slice(0, 80), x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 + window.scrollY };
      }),
  );
  log(`peças com Economy: ${JSON.stringify(tiles.slice(0, 6))}`);
  for (const index of [0, 1]) {
    const tile = tiles[index];
    if (!tile) break;
    log(`clicando em Economy do trecho ${index + 1}`);
    await page.evaluate((y) => window.scrollTo(0, y - 300), tile.y);
    const scrollY = await page.evaluate(() => window.scrollY);
    await page.mouse.click(tile.x, tile.y - scrollY);
    await page.waitForTimeout(6_000);
  }
  await page.waitForTimeout(8_000);
  const after = await page.evaluate(() => document.body.innerText);
  fs.writeFileSync(path.join(OUT_DIR, "screen-after-price.txt"), after);
  await page.screenshot({ path: path.join(OUT_DIR, "screen-after-price.png"), fullPage: true });
  log(`depois do clique:\n${after.split("\n").filter((line) => /avios|\d{1,3}[.,]\d{3}/i.test(line)).slice(0, 40).join("\n")}`);
} finally {
  await session.context.close().catch(() => {});
}
