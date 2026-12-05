import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import type { Request } from "playwright";
import { openChromeSession } from "../src/core/chrome-session.ts";
import { ROOT_DIR } from "../src/core/paths.ts";

// Which calls the Smiles SITE makes on its results page, to find out whether
// anything brings more than the 7 days of /v1/airlines/search or a price per
// cabin. Nothing is clicked except what is named below; the cookie banner is
// never accepted.
//
// Usage: AA_CHROME_PROFILE=/tmp/x AA_CDP_PORT=9333 npx tsx scripts/recon-smiles-site.ts GRU MIA 2027-02-10 BUSINESS

const [origin = "GRU", destination = "MIA", date = "2027-02-10", cabin = "ALL"] = process.argv.slice(2);
const OUT_DIR = path.join(ROOT_DIR, "data", "recon", "smiles-site");
fs.mkdirSync(OUT_DIR, { recursive: true });

const STATIC = /\.(js|css|png|jpe?g|svg|gif|woff2?|ico|webp)(\?|$)/i;
const SKIP_HEADERS = new Set(["cookie", "authorization"]);

function siteUrl(): string {
  const query = new URLSearchParams({
    adults: "1",
    cabin,
    children: "0",
    departureDate: `${Date.parse(`${date}T12:00:00Z`)}`,
    infants: "0",
    isElegible: "false",
    isFlexibleDateChecked: "false",
    returnDate: "",
    searchType: "g3",
    segments: "1",
    tripType: "2",
    originAirport: origin,
    originAirportIsAny: "false",
    destinationAirport: destination,
    destinAirportIsAny: "false",
    "novo-resultado-voos": "true",
  });
  return `https://www.smiles.com.br/mfe/emissao-passagem/?${query}`;
}

const session = await openChromeSession(false, "Smiles recon");
const { page } = session;
let seq = 0;

page.on("requestfinished", async (request: Request) => {
  const url = request.url();
  if (!/smiles\.com\.br/.test(url) || STATIC.test(url)) return;
  const response = await request.response();
  const headers = Object.fromEntries(
    Object.entries(request.headers()).filter(([name]) => !SKIP_HEADERS.has(name.toLowerCase())),
  );
  let body = "";
  try {
    body = (await response?.text()) ?? "";
  } catch {
    body = "";
  }
  const id = String(++seq).padStart(3, "0");
  console.log(`${id} ${request.method()} ${response?.status()} ${body.length}B ${url.slice(0, 220)}`);
  if (/api-|\/v\d\//.test(url)) {
    fs.writeFileSync(
      path.join(OUT_DIR, `${id}.json`),
      JSON.stringify({ method: request.method(), url, headers, postData: request.postData(), status: response?.status(), body }, null, 2),
    );
  }
});

console.log(`Abrindo ${siteUrl()}`);
await page.goto(siteUrl(), { waitUntil: "domcontentloaded", timeout: 90_000 }).catch((err: Error) => console.log(`goto: ${err.message}`));
await page.waitForTimeout(25_000);
console.log(`URL final: ${page.url()}`);
console.log(`Título: ${await page.title()}`);
fs.writeFileSync(path.join(OUT_DIR, "page.html"), await page.content());
await page.screenshot({ path: path.join(OUT_DIR, "page.png"), fullPage: false });
const buttons = await page.$$eval("button, a", (nodes) =>
  nodes.map((node) => (node.textContent ?? "").trim().replace(/\s+/g, " ")).filter((text) => text && text.length < 60),
);
console.log(`Botões e links: ${[...new Set(buttons)].slice(0, 80).join(" | ")}`);
await session.context.close();
