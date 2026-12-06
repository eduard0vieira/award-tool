import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { closeChromeSession, openChromeSession } from "../src/core/chrome-session.ts";
import { ROOT_DIR } from "../src/core/paths.ts";
import { turnOnPayWithMiles } from "../src/scrapers/tap/tap-login.ts";

// How many days in a row flytap.com answers a miles search from a signed-in
// tab before the WAF cuts. Uses the session saved in the bot's profile and stops
// if the login form shows up (sign in first with recon-tap-miles.ts). Stops at
// the first refusal: insisting only prolongs a block.
//
// Usage: AA_CHROME_PROFILE=~/.chrome-bot-tap AA_CDP_PORT=9337 npx tsx scripts/measure-tap-miles.ts GRU FCO 2027-03-01 20 5000 [star]

const [origin = "GRU", destination = "FCO", start = "2027-03-01", daysArg = "20", intervalArg = "5000", star] = process.argv.slice(2);
const starAlliance = star === "star";
const days = Number(daysArg);
const intervalMs = Number(intervalArg);
const OUT_DIR = path.join(ROOT_DIR, "data", "recon", `tap-measure-${origin}-${destination}`);
fs.mkdirSync(OUT_DIR, { recursive: true });

function addDays(date: string, offset: number): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}
// The results page of some days never finishes loading (2027-01-02 on 2026-12-06);
// TAP_PAGE_DATE opens another one, the token is the same.
const [year, month, day] = (process.env.TAP_PAGE_DATE ?? start).split("-");
const deeplink =
  `https://booking.flytap.com/booking/flights/deeplink?market=BR&language=en&origin=${origin}` +
  `&destination=${destination}&flightType=single&adt=1&chd=0&inf=0&flexibleDates=false&depDate=${day}.${month}.${year}`;

const session = await openChromeSession(false, "TAP measure");
const { page } = session;
let siteMiles: { headers: Record<string, string>; body: Record<string, unknown> } | null = null;
page.on("request", (request) => {
  if (!/availability\/search\?payWithMiles=true/.test(request.url())) return;
  siteMiles = { headers: request.headers(), body: JSON.parse(request.postData() ?? "{}") };
});

try {
  await page.goto(deeplink, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(15_000);
  await turnOnPayWithMiles(page, console.log);
  if (await page.locator("input#login").first().isVisible().catch(() => false)) {
    throw new Error("sessão da TAP caiu: rode recon-tap-miles.ts para entrar de novo");
  }
  const deadline = Date.now() + 60_000;
  while (!siteMiles && Date.now() < deadline) await page.waitForTimeout(1000);
  if (!siteMiles) throw new Error("o site não fez a busca em milhas depois de ligar Pay with Miles");
  const { headers, body } = siteMiles as { headers: Record<string, string>; body: Record<string, unknown> };
  const replayHeaders = Object.fromEntries(
    Object.entries(headers).filter(([name]) => /^(authorization|accept|content-type|x-dtpc)$/i.test(name)),
  );
  console.log(`cabeçalhos repetidos: ${Object.keys(replayHeaders).join(", ")}`);
  const claims = JSON.parse(Buffer.from((replayHeaders.authorization ?? "").split(".")[1] ?? "", "base64url").toString() || "{}");
  console.log(`token: escopos ${JSON.stringify(claims.scopes)}, válido por ${claims.exp && claims.iat ? Math.round((claims.exp - claims.iat) / 60) : "?"} min`);

  const started = Date.now();
  // TAP_BATCH days go out at once, like cheap-flights (3, no pause between batches).
  const batch = Number(process.env.TAP_BATCH) || 1;
  const fetchDay = async (date: string) => {
    const [y, m, d] = date.split("-");
    const dayBody = { ...body, ...(process.env.TAP_CABIN_CLASS ? { cabinClass: process.env.TAP_CABIN_CLASS } : {}), starAlliance, departureDate: [`${d}${m}${y}`], returnDate: `${d}${m}${y}` };
    const result = await page.evaluate(
      async ({ headers, body, starAlliance }) => {
        const response = await fetch(`/bfm/rest/booking/availability/search?payWithMiles=true&starAlliance=${starAlliance}`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45_000),
        });
        return { status: response.status, text: await response.text() };
      },
      { headers: replayHeaders, body: dayBody, starAlliance },
    );
    fs.writeFileSync(path.join(OUT_DIR, `${date}${starAlliance ? "-star" : ""}${process.env.TAP_CABIN_CLASS ? `-${process.env.TAP_CABIN_CLASS}` : ""}.json`), JSON.stringify({ request: dayBody, status: result.status, body: result.text }, null, 2));
    let summary: string;
    try {
      const json = JSON.parse(result.text);
      const offers = json.data?.offers?.listOffers ?? [];
      const cheapest = (cabin: string) =>
        Math.min(...offers.filter((offer: { outCabin: string }) => offer.outCabin === cabin).map((offer: { totalPoints: { price: number } }) => offer.totalPoints.price));
      summary = `status ${json.status}, ${json.data?.listOutbound?.length ?? "?"} itinerários, Y ${cheapest("Y")}, C ${cheapest("C")}, erros ${JSON.stringify(json.errors).slice(0, 120)}`;
    } catch {
      summary = `não é JSON: ${result.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160)}`;
    }
    console.log(`${date} HTTP ${result.status} (${Math.round((Date.now() - started) / 1000)}s): ${summary}`);
    return result.status;
  };
  for (let index = 0; index < days; index += batch) {
    const dates = Array.from({ length: Math.min(batch, days - index) }, (_, offset) => addDays(start, index + offset));
    const statuses = await Promise.all(dates.map(fetchDay));
    if (statuses.some((status) => status !== 200)) break;
    if (intervalMs > 0) await page.waitForTimeout(intervalMs);
  }
} finally {
  await closeChromeSession(session).catch(() => {});
}
process.exit(0);
