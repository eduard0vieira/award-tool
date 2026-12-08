import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../src/core/paths.ts";
import { aaBookingLink, startAaSession, type AaCabin } from "../src/scrapers/aa/aa.scraper.ts";

// Saves what the AA results page knows about one day's itineraries: the
// embedded ng-state and every /booking/api/ call it makes, to find where the
// connecting airports live.
//
// Usage: npx tsx scripts/recon-aa-itinerary.ts GRU MCO 2027-02-10 business

const [origin = "GRU", destination = "MCO", date = "2027-02-10", cabin = "business"] = process.argv.slice(2);
const DIR = path.join(ROOT_DIR, "data", "recon", `aa-itinerary-${origin}-${destination}-${date}`);
fs.mkdirSync(DIR, { recursive: true });

const session = await startAaSession(false);
const { page } = session;
let seq = 0;
page.on("requestfinished", async (request) => {
  if (!/\/booking\/api\//.test(request.url())) return;
  const response = await request.response();
  const body = (await response?.text().catch(() => "")) ?? "";
  const id = `net-${String(++seq).padStart(2, "0")}`;
  console.log(`${id} ${request.method()} ${response?.status()} ${body.length}B ${new URL(request.url()).pathname}`);
  fs.writeFileSync(path.join(DIR, `${id}.json`), JSON.stringify({ url: request.url(), postData: request.postData(), status: response?.status(), body }, null, 2));
});

try {
  await page.goto(aaBookingLink({ origin, destination, passengers: 1, cabin: cabin as AaCabin }, date), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForURL(/choose-flights/, { timeout: 30_000 }).catch(() => console.log("sem choose-flights em 30 s"));
  await page.waitForTimeout(12_000);
  const readState = () => page.evaluate(() => document.querySelector("#ng-state")?.textContent ?? null).catch(() => null);
  // The captcha is for a person to solve in this window; the script only waits.
  for (let waited = 0; !(await readState()) && waited < 10 * 60_000; waited += 5000) {
    if (waited % 60_000 === 0) console.log("esperando: resolva o captcha da AA na janela do Chrome do bot");
    await page.waitForTimeout(5000);
  }
  await page.waitForTimeout(5000);
  const state = await readState();
  console.log(`url: ${page.url().slice(0, 90)}; ng-state: ${state?.length ?? "ausente"}`);
  if (state) fs.writeFileSync(path.join(DIR, "ng-state.json"), state);
  await page.screenshot({ path: path.join(DIR, "page.png") });
} finally {
  await session.context.close().catch(() => {});
}
