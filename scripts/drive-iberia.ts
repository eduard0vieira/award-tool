import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ROOT_DIR } from "../src/core/paths.ts";
import { logIn, openResultsPage, startIberiaSession } from "../src/scrapers/iberia/iberia.scraper.ts";

// Opens one Iberia results page and keeps it open for step-by-step recon: each
// file dropped in data/recon/iberia-drive/inbox/ is the body of an async
// function of (page, out), run once, its result and a screenshot written next
// to it. One login and one /availability call for the whole session, since the
// login dies with the window and the quota is ~22 calls. Ends after 30 min
// with no step, or on a step named exit.js.
//
// Usage: npx tsx scripts/drive-iberia.ts GRU FCO 2027-02-10

const [origin = "GRU", destination = "FCO", date = "2027-02-10"] = process.argv.slice(2);
const DIR = path.join(ROOT_DIR, "data", "recon", "iberia-drive");
const INBOX = path.join(DIR, "inbox");
fs.mkdirSync(INBOX, { recursive: true });
const log = (message: string) => {
  console.log(message);
  fs.appendFileSync(path.join(DIR, "log.txt"), `${new Date().toISOString().slice(11, 19)} ${message}\n`);
};

const session = await startIberiaSession(false);
const { page } = session;
let seq = 0;
page.on("requestfinished", async (request) => {
  if (!["xhr", "fetch"].includes(request.resourceType())) return;
  const url = new URL(request.url());
  if (!/ibisservices\.iberia\.com/.test(url.hostname) && !/\/api\//.test(url.pathname)) return;
  const response = await request.response();
  const body = (await response?.text().catch(() => "")) ?? "";
  const id = `net-${String(++seq).padStart(3, "0")}`;
  const route = `${url.hostname}${url.pathname.replace(/\/members\/\d+/, "/members/[número]")}`;
  log(`${id} ${request.method()} ${response?.status()} ${body.length}B ${route}`);
  fs.writeFileSync(path.join(DIR, `${id}.json`), JSON.stringify({ route, postData: request.postData(), status: response?.status(), body }, null, 2));
});

page.on("requestfailed", (request) => {
  if (!/ibisservices\.iberia\.com/.test(request.url())) return;
  log(`falhou ${request.method()} ${new URL(request.url()).pathname} ${request.failure()?.errorText ?? ""}`);
});

try {
  await page.goto("https://login.iberia.com/IDY_LoginPage?market=BRpt", { waitUntil: "domcontentloaded", timeout: 60_000 }).catch((error: Error) => {
    if (!/ERR_ABORTED/.test(error.message)) throw error;
  });
  await page.waitForTimeout(4000);
  if (/login\.iberia\.com/.test(page.url())) await logIn(page, log);
  await openResultsPage(page, { origin, destination, passengers: 1 }, date, log);
  await page.waitForTimeout(12_000);
  log(`pronto: ${page.url().slice(0, 80)}. Esperando passos em ${INBOX}`);

  let idleSince = Date.now();
  while (Date.now() - idleSince < 30 * 60_000) {
    const step = fs.readdirSync(INBOX).filter((name) => name.endsWith(".js")).sort()[0];
    if (!step) {
      await page.waitForTimeout(1000);
      continue;
    }
    idleSince = Date.now();
    const file = path.join(INBOX, step);
    const code = fs.readFileSync(file, "utf8");
    fs.rmSync(file);
    if (step === "exit.js") break;
    const name = step.replace(/\.js$/, "");
    let result: unknown;
    try {
      const run = new Function("page", "out", `return (async () => {\n${code}\n})();`) as (p: typeof page, o: string) => Promise<unknown>;
      result = await run(page, DIR);
    } catch (error) {
      result = { error: (error as Error).message };
    }
    fs.writeFileSync(path.join(DIR, `${name}.result.txt`), typeof result === "string" ? result : JSON.stringify(result, null, 2));
    await page.screenshot({ path: path.join(DIR, `${name}.png`) }).catch(() => {});
    log(`passo ${name} feito`);
  }
} finally {
  log("fim.");
  await session.context.close().catch(() => {});
}
