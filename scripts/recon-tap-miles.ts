import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { closeChromeSession, openChromeSession } from "../src/core/chrome-session.ts";
import { ROOT_DIR } from "../src/core/paths.ts";
import { logInIfAsked, turnOnPayWithMiles } from "../src/scrapers/tap/tap-login.ts";

// Records what flytap.com answers to a miles search. Without a login the WAF
// answers ACCESS DENIED (HTTP 429), even for the site's own request flipped to
// payWithMiles (2026-12-05), so this opens the results page, turns on Pay with
// Miles and signs in with TAP_EMAIL/TAP_PASSWORD; the site then searches in
// miles by itself and every bfm call is saved.
//
// Usage: AA_CHROME_PROFILE=~/.chrome-bot-tap AA_CDP_PORT=9337 npx tsx scripts/recon-tap-miles.ts GRU FCO 2027-03-15 [flex]

const [origin = "GRU", destination = "FCO", date = "2027-03-15", flex] = process.argv.slice(2);
const flexibleDates = flex === "flex";
const OUT_DIR = path.join(ROOT_DIR, "data", "recon", `tap-${origin}-${destination}-${date}${flexibleDates ? "-flex" : ""}`);
fs.mkdirSync(OUT_DIR, { recursive: true });
const [year, month, day] = date.split("-");
const WAIT_FOR_LOGIN_MS = 10 * 60_000;

const deeplink =
  `https://booking.flytap.com/booking/flights/deeplink?market=BR&language=en&origin=${origin}` +
  `&destination=${destination}&flightType=single&adt=1&chd=0&inf=0&flexibleDates=${flexibleDates}&depDate=${day}.${month}.${year}`;

const session = await openChromeSession(false, "TAP recon");
const { page } = session;
let seq = 0;
let milesAnswered = false;
page.on("requestfinished", async (request) => {
  if (!/booking\.flytap\.com\/bfm\/rest/.test(request.url())) return;
  const response = await request.response();
  const body = (await response?.text().catch(() => "")) ?? "";
  const headers = Object.fromEntries(Object.entries(request.headers()).filter(([name]) => !/^(cookie|authorization)$/i.test(name)));
  const route = new URL(request.url()).pathname + new URL(request.url()).search;
  const id = String(++seq).padStart(3, "0");
  console.log(`${id} ${request.method()} ${response?.status()} ${body.length}B ${route.slice(0, 120)}`);
  if (/\/login\//.test(route)) return;
  fs.writeFileSync(path.join(OUT_DIR, `site-${id}.json`), JSON.stringify({ route, headers, postData: request.postData(), status: response?.status(), body }, null, 2));
  if (/payWithMiles=true/.test(route) && /availability|calendar/.test(route) && response?.status() === 200) milesAnswered = true;
});

try {
  await page.goto(deeplink, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(15_000);
  await turnOnPayWithMiles(page, console.log);
  await logInIfAsked(page, console.log);
  const deadline = Date.now() + WAIT_FOR_LOGIN_MS;
  while (!milesAnswered && Date.now() < deadline) await page.waitForTimeout(3_000);
  if (!milesAnswered) {
    console.log("Nenhuma busca em milhas respondeu 200 dentro do prazo.");
  } else {
    await page.waitForTimeout(10_000);
    fs.writeFileSync(path.join(OUT_DIR, "screen.txt"), await page.evaluate(() => document.body.innerText));
    await page.screenshot({ path: path.join(OUT_DIR, "screen.png"), fullPage: true });
    console.log("Busca em milhas gravada.");
  }
} finally {
  await closeChromeSession(session).catch(() => {});
}
process.exit(0);
