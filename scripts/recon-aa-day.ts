import fs from "node:fs";
import path from "node:path";
import { FIXTURES_DIR } from "../src/core/paths.ts";
import { closeChromeSession } from "../src/core/chrome-session.ts";
import { aaBookingLink, startAaSession } from "../src/scrapers/aa/aa.scraper.ts";

// Saves one day's AA results page state (ng-state), trimmed to the fields the
// bot reads, as a fixture. Usage: npx tsx scripts/recon-aa-day.ts GRU BOS 2027-03-03 business
const [origin = "GRU", destination = "BOS", date = "2027-03-03", cabin = "business"] = process.argv.slice(2);

const session = await startAaSession(false);
try {
  const page = session.page;
  await page.goto(aaBookingLink({ origin, destination, passengers: 1, cabin: cabin as "business" }, date), { waitUntil: "domcontentloaded" });
  let text: string | null = null;
  for (let waited = 0; !text && waited < 40; waited++) {
    await page.waitForTimeout(1000);
    text = await page.evaluate(() => document.getElementById("ng-state")?.textContent ?? null).catch(() => null);
    if (text && !text.includes('"itineraryResult"')) text = null;
  }
  if (!text) throw new Error(`no ng-state at ${page.url()}`);
  const result = JSON.parse(text).SearchData.itineraryResult;
  const trimmed = {
    source: `aa.com choose-flights ng-state, ${origin}-${destination} ${date}, cabin=${cabin}, read on ${new Date().toISOString().slice(0, 10)}; trimmed to the fields the bot reads`,
    SearchData: {
      itineraryResult: {
        error: result.error,
        slices: result.slices.map((slice: Record<string, any>) => ({
          stops: slice.stops,
          connectingCities: slice.connectingCities.map((group: { code: string }[]) => group.map((city) => ({ code: city.code }))),
          pricingDetail: slice.pricingDetail.map((price: Record<string, unknown>) => ({
            productType: price.productType,
            perPassengerAwardPoints: price.perPassengerAwardPoints,
            productAvailable: price.productAvailable,
          })),
        })),
      },
    },
  };
  const file = path.join(FIXTURES_DIR, `aa-day-${origin}-${destination}.json`);
  fs.writeFileSync(file, JSON.stringify(trimmed, null, 1) + "\n");
  console.log(`${file}: ${trimmed.SearchData.itineraryResult.slices.length} itineraries`);
} finally {
  await closeChromeSession(session);
}
// The shared bot browser keeps the event loop alive after the session closes.
process.exit(0);
