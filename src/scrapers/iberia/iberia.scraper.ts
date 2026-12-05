import type { Frame, Locator, Page } from "playwright";
import { openChromeSession, type ChromeSession } from "../../core/chrome-session.ts";
import {
  formatDatesByMonth,
  RateLimiter,
  type OnLog,
  type OnNotice,
  type OnProgress,
  type ReportSection,
  type ShouldStop,
} from "../../core/common.ts";

// Iberia (Avios), written against real responses saved in `fixtures/` and
// documented in `docs/recon/iberia.md`.
//
// The sweep comes from ONE endpoint:
//
//   POST /api/sse-rpa/rs/v1/calendar/grid  → 191 days in one response; the ones
//   with an award carry `avios`, the others simply lack the field
//
// It is what the "Vista mensal de voos" screen uses. `/availability`, which the
// old project hit, returns seats per flight and NO price, so it cannot work
// alone (see "why no seats" further down).

export type IberiaSession = ChromeSession;

export type IberiaSearchParams = {
  origin: string; // IATA
  destination: string;
  passengers: number;
};

export type IberiaDay = {
  date: string; // YYYY-MM-DD
  avios: number; // the day's lowest, across every cabin
};

type SweepWindow = { from: string; until: string };

// Missing data and a failed search are different states, and Iberia has a
// third: a request that never gets an answer (seen when the site cut a run of
// searches). Treating that as "no availability" would tell the client "nothing
// found" for a search that never went out.
export type IberiaResult =
  | { kind: "ok"; days: IberiaDay[]; window: SweepWindow }
  | { kind: "no_availability"; window: SweepWindow }
  | { kind: "partial"; days: IberiaDay[]; window: SweepWindow; reason: string }
  | { kind: "error"; reason: string; http?: number };

const IBERIA_MIN_INTERVAL_MS = Number(process.env.IBERIA_SEARCH_INTERVAL_MS) || 8000;
const DETAIL_BATCH_SIZE = Number(process.env.IBERIA_DETAIL_BATCH) || 1;
const PAUSE_AFTER_FAILURE_MS = 30_000;
const iberiaRateLimiter = new RateLimiter(IBERIA_MIN_INTERVAL_MS);
const ERROR_SCREEN_PAUSE_MS = Number(process.env.IBERIA_ERROR_PAUSE_MS) || 3 * 60_000;

// The observed grid returned 191 days for `maxSearchTime: 359` and started
// TODAY, not at the requested date. The window's behavior is unconfirmed, so the
// sweep assumes no size: it asks, looks how far it got, and asks again from the
// next day while it advances. The cap only keeps it from spinning if the site
// ignores the date.
const MAX_GRID_CALLS = 4;
const DAYS_TO_COVER = 359;
const MARKET = process.env.IBERIA_MARKET || "US";

export async function startIberiaSession(headless = false): Promise<IberiaSession> {
  const session = await openChromeSession(headless, "Iberia");
  watchAuthorization(session.page);
  await session.page.goto("https://www.iberia.com/br/", { waitUntil: "domcontentloaded", timeout: 60_000 });
  await session.page.waitForTimeout(4000);
  return session;
}

function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function daysFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDate(date);
}

// Deep link to the results screen in the site's own format. Reaching the
// results by URL avoids driving the home form, which has an ambiguous
// autocomplete (typing "MAD" offers Madison before Madrid), a promo banner over
// the button and a datepicker that ignores typed text.
export function iberiaBookingLink(params: IberiaSearchParams, date: string): string {
  const [year, month, day] = date.split("-") as [string, string, string];
  const query = new URLSearchParams({
    market: MARKET,
    // `fromMarket`, `bookingMarket` and `quadrigam` are copied from the URL the
    // site builds. `quadrigam` has no known meaning here: it is in because it
    // was in the real request that worked, not by deduction.
    fromMarket: "BR",
    bookingMarket: "BR",
    quadrigam: "IBHMPA",
    language: "pt",
    appliesOMB: "false",
    splitEndCity: "false",
    initializedOMB: "true",
    flexible: "true",
    TRIP_TYPE: "1",
    BEGIN_CITY_01: params.origin.toUpperCase(),
    END_CITY_01: params.destination.toUpperCase(),
    BEGIN_DAY_01: day,
    BEGIN_MONTH_01: `${year}${month}`,
    BEGIN_YEAR_01: year,
    END_DAY_01: "",
    END_MONTH_01: "",
    END_YEAR_01: "",
    FARE_TYPE: "R",
    ADT: String(params.passengers),
    CHD: "0",
    INF: "0",
    residentCode: "",
    familianumerosa: "",
    boton: "Buscar",
    pagoAvios: "true",
  });
  return `https://www.iberia.com/flights/?${query.toString()}#!/availability`;
}

// Headers copied from the site's real call (recon notes, section 7). Not
// decoration: with only `content-type`, `/availability` answers 401 even with
// the valid bearer that `/calendar/grid` accepts.
export function iberiaHeaders(authorization: string, screen: "availability" | "calendar") {
  return {
    accept: "application/json, text/plain, */*",
    "accept-language": "pt-BR",
    "content-type": "application/json",
    authorization,
    "x-observations-current-page": screen,
    "x-observations-origin-page": screen,
    "x-request-appversion": "26.15.5",
    "x-request-device": "macintosh|chrome|153.0.0.0",
    "x-request-osversion": "mac|mac-os-x-15",
  };
}

type GridItem = { date?: string; avios?: number; lock?: boolean };
type GridResponse = {
  outbound?: { availabilityCalendar?: GridItem[] };
  errors?: { code?: string; reason?: string }[];
};

function gridRequestBody(params: IberiaSearchParams, date: string) {
  return {
    isPetFlight: false,
    slices: [{ origin: params.origin.toUpperCase(), destination: params.destination.toUpperCase(), date }],
    passengers: [{ passengerType: "ADULT", count: String(params.passengers) }],
    marketCode: MARKET,
    preferredCabin: "",
    maxSearchTime: DAYS_TO_COVER,
  };
}

// `ibisservices.iberia.com` requires `authorization: Bearer`, a token the SPA
// keeps in memory rather than a cookie, so a fetch from inside the page does not
// inherit it (it came back 401). Instead of forging a token, listen to what the
// page itself sends: the results screen calls `/availability` on load, and the
// value comes from there. Nothing is printed or stored.
const tokenByPage = new WeakMap<Page, string>();
const watchedPages = new WeakSet<Page>();

function watchAuthorization(page: Page) {
  if (watchedPages.has(page)) return;
  watchedPages.add(page);
  page.on("request", (request) => {
    if (!/ibisservices\.iberia\.com/.test(request.url())) return;
    const headers = request.headers();
    const authorization = headers["authorization"] ?? headers["Authorization"];
    if (authorization) tokenByPage.set(page, authorization);
  });
}

// The last token the page used, so the flight detail can reuse the session
// without reopening the search.
export function currentAuthorization(page: Page): string | null {
  return tokenByPage.get(page) ?? null;
}

// The results screen is a hash route and takes a while to settle: checking once
// right after load catches an intermediate state. Wait for a conclusion.
async function waitForScreenToSettle(page: Page) {
  const deadline = Date.now() + 30_000;
  while (
    Date.now() < deadline &&
    !/#!\/(availability|ibbkerror)/.test(page.url()) &&
    !/login\.iberia\.com/.test(page.url())
  ) {
    await page.waitForTimeout(1500);
  }
  await page.waitForTimeout(2000);
}

// The OneTrust notice lays a dark filter over the whole page that swallows every
// click: the login's submit "worked" and nothing happened. Declines the
// non-essential cookies (never accepts) and, if the filter stays, moves it out
// of the way, which answers nothing.
async function declineCookies(page: Page, onLog: OnLog) {
  const visible = (selector: string) => page.locator(selector).first().isVisible().catch(() => false);
  if (await visible("#onetrust-reject-all-handler")) {
    await page.locator("#onetrust-reject-all-handler").first().click({ timeout: 5000 });
  } else if (await visible("#onetrust-pc-btn-handler")) {
    await page.locator("#onetrust-pc-btn-handler").first().click({ timeout: 5000 });
    await page.locator(".ot-pc-refuse-all-handler").first().click({ timeout: 10_000 });
  } else {
    return;
  }
  await page.waitForTimeout(1000);
  const removed = await page.evaluate(`(() => {
    const filters = [...document.querySelectorAll(".onetrust-pc-dark-filter")];
    for (const element of filters) element.remove();
    return filters.length;
  })()`);
  onLog(`Iberia: cookies não essenciais recusados${removed ? "; sobreposição do aviso removida" : ""}.`);
}

// How long a login that stopped for a person (a code, a captcha, a refused
// password) waits for them to finish in the bot's window.
const LOGIN_WAIT_MS = Number(process.env.IBERIA_LOGIN_WAIT_MS) || 5 * 60_000;

// The same entry as the Login menu on iberia.com (read there on 2026-12-03).
// Opening IDY_LoginPage on its own signs in to login.iberia.com only: its
// startURL is null, iberia.com never receives the code, and the login screen
// comes back clean as if the password were wrong.
const LOGIN_URL =
  "https://login.iberia.com/services/oauth2/authorize/expid_2BRpt" +
  "?client_id=3MVG98_Psg5cppyYNQC4m0lz1SyxsnyZ.TvQ4SHpYjeUKvc2_8ZBmjwS8nspd7op4N1dks_oUbY4hLCAejD8L" +
  "&redirect_uri=https://www.iberia.com/integration/ibplus/login/&prompt=login&response_type=code";

// Automatic login with what is in .env. Credentials are never printed or
// stored, only typed into the site's own form. Whatever the form leaves to a
// person is announced on the card and waited for, in the visible bot window.
export async function logIn(page: Page, onLog: OnLog, onNotice: OnNotice = () => {}) {
  const email = process.env.IBERIA_EMAIL;
  const password = process.env.IBERIA_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "Iberia: login exigido e IBERIA_EMAIL/IBERIA_PASSWORD ausentes no .env. " +
        "Preencha as variáveis ou rode `npx tsx scripts/recon-iberia.ts GRU MAD` e conclua o login na janela.",
    );
  }

  onLog("Iberia: sessão expirada. Novo login em iberia.com.");
  await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch((error: Error) => {
    if (!/ERR_ABORTED/.test(error.message)) throw error;
  });
  // The cookie notice arrives seconds after the form and re-renders it, erasing
  // whatever was already typed; let it come and decline it first.
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch((error: Error) => {
    onLog(`Iberia: tela de login não carregou por completo em 15 s (${error.message.split("\n")[0]}). Login prossegue.`);
  });
  await declineCookies(page, onLog);
  const EMAIL_SELECTOR = 'input[name="loginPage:theForm:loginEmailInput"], input[type="email"], input[name*="mail" i]';

  let form: Page | Frame | null = null;
  const deadline = Date.now() + 25_000;
  while (!form && Date.now() < deadline) {
    // With login.iberia.com still signed in, the entry hands the code straight
    // back to iberia.com and no form ever shows: the session is renewed.
    if (/^https:\/\/www\.iberia\.com\//.test(page.url())) {
      onLog("Iberia: sessão renovada sem senha.");
      return;
    }
    for (const context of [page, ...page.frames()]) {
      if (await context.locator(EMAIL_SELECTOR).first().isVisible().catch(() => false)) {
        form = context;
        break;
      }
    }
    if (!form) await page.waitForTimeout(1500);
  }
  if (!form) throw new Error("Iberia: campo de e-mail não encontrado na tela de login.");
  await declineCookies(page, onLog);

  // Type and check, not type and hope: the login form is Visualforce and
  // re-renders after loading, erasing what was typed. The symptom is cruel: the
  // login screen comes back clean, no error, as if the password were wrong.
  const typeInto = async (field: Locator, value: string, label: string) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      await field.fill(value).catch(() => {});
      await page.waitForTimeout(600);
      if ((await field.inputValue().catch(() => "")).length === value.length) return true;
      onLog(`Iberia: campo de ${label} perdeu o valor (tentativa ${attempt}). Valor digitado novamente.`);
      await field.click({ timeout: 5000 }).catch(() => {});
      await field.type(value, { delay: 60 }).catch(() => {});
      await page.waitForTimeout(600);
      if ((await field.inputValue().catch(() => "")).length === value.length) return true;
    }
    return false;
  };

  const emailField = form.locator(EMAIL_SELECTOR).first();
  if (!(await typeInto(emailField, email, "e-mail"))) {
    throw new Error("Iberia: campo de e-mail do login não reteve o valor (página em nova renderização).");
  }
  const passwordField = form.locator('input[type="password"]').first();
  if (!(await passwordField.isVisible().catch(() => false))) {
    await submitLogin(form);
    await passwordField.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
  }
  if (!(await passwordField.isVisible().catch(() => false))) {
    throw new Error("Iberia: campo de senha não encontrado na tela de login.");
  }
  if (!(await typeInto(passwordField, password, "senha"))) {
    throw new Error("Iberia: campo de senha do login não reteve o valor.");
  }
  // One last check before submitting: if a field emptied in between, submitting
  // now would only bring the clean screen back.
  const emailOk = (await emailField.inputValue().catch(() => "")).length === email.length;
  const passwordOk = (await passwordField.inputValue().catch(() => "")).length === password.length;
  if (!emailOk || !passwordOk) {
    throw new Error(
      `Iberia: campos do login vazios no envio (e-mail ${emailOk ? "ok" : "vazio"}, senha ${passwordOk ? "ok" : "vazia"}).`,
    );
  }
  if (!(await submitLogin(form))) throw new Error("Iberia: botão de envio não encontrado na tela de login.");

  const onLoginPage = () => /login\.iberia\.com/.test(page.url());
  const automaticDeadline = Date.now() + 30_000;
  while (Date.now() < automaticDeadline && onLoginPage()) await page.waitForTimeout(2000);
  if (onLoginPage()) {
    const minutes = Math.round(LOGIN_WAIT_MS / 60000);
    const notice =
      "Iberia: login exige etapa adicional (código, captcha ou senha recusada). " +
      `Conclua o login na janela do Chrome do bot; a busca continua em seguida. Tempo limite: ${minutes} min.`;
    await page.bringToFront().catch(() => {});
    onNotice(notice);
    onLog(notice);
    const manualDeadline = Date.now() + LOGIN_WAIT_MS;
    while (Date.now() < manualDeadline && onLoginPage()) await page.waitForTimeout(2000);
    onNotice("");
    if (onLoginPage()) {
      throw new Error(
        `Iberia: login não concluído em ${minutes} min. Confira IBERIA_EMAIL e IBERIA_PASSWORD no .env ` +
          "ou rode `npm run login:iberia` e conclua o login na janela.",
      );
    }
  }
  onLog("Iberia: login concluído.");
}

async function submitLogin(form: Page | Frame): Promise<boolean> {
  for (const selector of [
    'input[name="loginPage:theForm:loginSubmit"]',
    'button[type="submit"]',
    'input[type="submit"]',
    'button:has-text("Fazer login")',
    'button:has-text("Continuar")',
  ]) {
    const button = form.locator(selector).first();
    if (!(await button.isVisible().catch(() => false))) continue;
    // A click that never lands (the cookie notice's dark layer took it on
    // 2026-12-03) used to pass as a submitted login and end in a 5 min wait.
    await button.click({ timeout: 10_000 }).catch((err: Error) => {
      throw new Error(`Iberia: falha ao clicar em "Fazer login" (${err.message.split("\n")[0]}).`);
    });
    return true;
  }
  return false;
}

// The site rewrites the URL while navigating (hash route), which Playwright
// reports as ERR_ABORTED even when the page loads. The final URL decides, not goto's result.
async function gotoIgnoringHashAbort(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 }).catch((error: Error) => {
    if (!/ERR_ABORTED/.test(error.message)) throw error;
  });
}

export async function openResultsPage(
  page: Page,
  params: IberiaSearchParams,
  date: string,
  onLog: OnLog,
  onNotice: OnNotice = () => {},
) {
  const url = iberiaBookingLink(params, date);
  onLog(`Iberia: abrindo busca em Avios ${params.origin} → ${params.destination}.`);
  await gotoIgnoringHashAbort(page, url);
  await waitForScreenToSettle(page);

  // The URL carries back what the site understood. Checking it here keeps the
  // source from sweeping an airport nobody asked for: in one recon run the
  // search went to Madison (MSN) instead of Madrid (MAD) and the screen answered
  // "no seats", which looks like a legitimate answer.
  const finalUrl = page.url();
  for (const [field, expected] of [
    ["BEGIN_CITY_01", params.origin.toUpperCase()],
    ["END_CITY_01", params.destination.toUpperCase()],
  ] as const) {
    const actual = new RegExp(`${field}=([A-Z]{3})`).exec(finalUrl)?.[1];
    if (actual && actual !== expected) {
      throw new Error(`Iberia: busca aberta com ${field}=${actual} em vez de ${expected}.`);
    }
  }

  // Iberia's session in the profile drops within minutes, so landing on the
  // login is routine, not an exception: log in and repeat the search. Without
  // credentials in .env nothing can be done alone, and the error says exactly that.
  if (/login\.iberia\.com/.test(page.url())) {
    await logIn(page, onLog, onNotice);
    await gotoIgnoringHashAbort(page, url);
    await waitForScreenToSettle(page);
    if (/login\.iberia\.com/.test(page.url())) {
      throw new Error("Iberia: busca redirecionada para o login mesmo após login concluído.");
    }
  }

  // The error screen is Iberia's quota running out (section 16 of the recon:
  // ~40–60 queries in a row), and a round trip's return starts right after the
  // outbound used it up (2026-12-01, GRU⇄MAD). One pause and a second try
  // before giving up.
  if (/ibbkerror/.test(page.url())) {
    const minutes = Math.round(ERROR_SCREEN_PAUSE_MS / 60_000);
    const message = `Iberia: tela de erro "não podemos mostrar os voos" (limite de consultas). Nova tentativa em ${minutes} min.`;
    onNotice(message);
    onLog(message);
    await page.waitForTimeout(ERROR_SCREEN_PAUSE_MS);
    onNotice("");
    await gotoIgnoringHashAbort(page, url);
    await waitForScreenToSettle(page);
  }
  if (/ibbkerror/.test(page.url())) {
    throw new Error(
      `Iberia: tela de erro "não podemos mostrar os voos" persiste após ${Math.round(ERROR_SCREEN_PAUSE_MS / 60_000)} min de espera (limite de consultas). ` +
        "Tente novamente em cerca de 15 min.",
    );
  }
}

async function fetchGrid(
  page: Page,
  params: IberiaSearchParams,
  date: string,
  authorization: string,
): Promise<{ days: IberiaDay[]; lastDate: string | null; locked: number }> {
  const response = await page.evaluate(
    async ({ body, headers }) => {
      try {
        const result = await fetch("https://ibisservices.iberia.com/api/sse-rpa/rs/v1/calendar/grid", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          credentials: "include",
        });
        return { status: result.status, text: await result.text() };
      } catch (error) {
        return { status: -1, text: String(error) };
      }
    },
    { body: gridRequestBody(params, date), headers: iberiaHeaders(authorization, "calendar") },
  );

  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `Iberia: autorização recusada (HTTP ${response.status}), provável sessão expirada no perfil do Chrome. ` +
        "Rode `npx tsx scripts/recon-iberia.ts GRU MAD` para refazer o login.",
    );
  }

  // -1 is the third state: the request never came back. It never becomes "no
  // availability"; it is a failed search and goes up as an error.
  if (response.status === -1) {
    throw new Error(`Iberia: calendário sem resposta (${response.text.slice(0, 120)}).`);
  }
  if (response.status === 404) {
    // This 404 is semantic ("Disponibilidade não encontrada"), not a wrong route.
    return { days: [], lastDate: null, locked: 0 };
  }
  if (response.status !== 200) {
    throw new Error(`Iberia: calendário respondeu HTTP ${response.status} (a partir de ${date}).`);
  }

  return readIberiaCalendar(response.text, date);
}

export function readIberiaCalendar(text: string, date: string): { days: IberiaDay[]; lastDate: string | null; locked: number } {
  let body: GridResponse;
  try {
    body = JSON.parse(text) as GridResponse;
  } catch {
    throw new Error(`Iberia: calendário em formato diferente de JSON (a partir de ${date}).`);
  }

  const calendar = body.outbound?.availabilityCalendar;
  if (!calendar) {
    throw new Error(
      `Iberia: campo 'outbound.availabilityCalendar' ausente no calendário (a partir de ${date}). ` +
        `Início do corpo: ${text.slice(0, 200)}`,
    );
  }

  const days: IberiaDay[] = [];
  let locked = 0;
  let lastDate: string | null = null;

  for (const item of calendar) {
    if (typeof item.date !== "string") throw new Error(`Iberia: dia do calendário sem o campo 'date' (a partir de ${date}).`);
    if (!lastDate || item.date > lastDate) lastDate = item.date;
    // Absent avios is a day without award (recon, iberia.md); present with
    // another type is a changed format.
    if (item.avios === undefined) continue;
    if (typeof item.avios !== "number") {
      throw new Error(`Iberia: campo 'avios' de ${item.date} não é um número (${JSON.stringify(item.avios)}).`);
    }
    if (item.lock === true) {
      // `lock: true` only showed up later, with an unconfirmed meaning. The day
      // stays out, but only counts as a loss when it HAD a price: a locked day
      // without `avios` is no award at all, and calling the sweep partial for it
      // would be noise over nothing.
      locked++;
      continue;
    }
    days.push({ date: item.date, avios: item.avios });
  }

  return { days, lastDate, locked };
}

export async function searchIberiaYear(
  page: Page,
  params: IberiaSearchParams,
  onLog: OnLog = () => {},
  onProgress: OnProgress = () => {},
  onNotice: OnNotice = () => {},
  shouldStop: ShouldStop = () => false,
): Promise<IberiaResult> {
  const firstDate = daysFromToday(1);
  const horizon = daysFromToday(DAYS_TO_COVER);

  watchAuthorization(page);
  try {
    await iberiaRateLimiter.waitTurn();
    await openResultsPage(page, params, firstDate, onLog, onNotice);
  } catch (error) {
    return { kind: "error", reason: error instanceof Error ? error.message : String(error) };
  }

  const authorization = currentAuthorization(page);
  if (!authorization) {
    return {
      kind: "error",
      reason:
        "Iberia: página de resultados sem chamada com Authorization; busca impossível sem o token do site. " +
        "Confira se a sessão da Iberia Club está válida no perfil do Chrome.",
    };
  }
  onProgress(0.15);

  const byDate = new Map<string, IberiaDay>();
  let totalLocked = 0;
  let cursor = firstDate;
  let reach: string | null = null;
  let partialReason: string | null = null;

  for (let call = 1; call <= MAX_GRID_CALLS; call++) {
    if (shouldStop()) {
      partialReason = "busca cancelada";
      break;
    }

    let grid: Awaited<ReturnType<typeof fetchGrid>>;
    try {
      await ensureOnSearchPage(page, params, cursor, onLog, onNotice);
      await iberiaRateLimiter.waitTurn();
      grid = await fetchGrid(page, params, cursor, currentAuthorization(page) ?? authorization);
    } catch (error) {
      partialReason = error instanceof Error ? error.message : String(error);
      onLog(`Iberia: falha no calendário a partir de ${cursor}: ${partialReason}`);
      break;
    }

    for (const day of grid.days) byDate.set(day.date, day);
    totalLocked += grid.locked;
    onLog(
      `Iberia: calendário a partir de ${cursor}, ${grid.days.length} dia(s) com prêmio` +
        (grid.lastDate ? ` até ${grid.lastDate}.` : "."),
    );

    // The window did not advance: insisting would only repeat the same answer.
    // It is also the sign that the body's `date` does not move the grid's start.
    if (!grid.lastDate || (reach && grid.lastDate <= reach)) {
      if (call > 1) onLog("Iberia: calendário sem datas novas. Varredura encerrada.");
      reach = grid.lastDate ?? reach;
      break;
    }
    reach = grid.lastDate;
    onProgress(0.15 + 0.85 * (call / MAX_GRID_CALLS));

    if (reach >= horizon) break;

    const next = new Date(`${reach}T00:00:00`);
    next.setDate(next.getDate() + 1);
    cursor = isoDate(next);
  }

  onProgress(1);

  const window = { from: firstDate, until: reach ?? firstDate };
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));

  if (totalLocked > 0) {
    partialReason =
      `${totalLocked} dia(s) com preço bloqueado (lock) excluídos` + (partialReason ? `; ${partialReason}` : "");
  }

  if (partialReason) return { kind: "partial", days, window, reason: partialReason };
  if (days.length === 0) return { kind: "no_availability", window };
  return { kind: "ok", days, window };
}

// Ceiling in absolute Avios (e.g. 40000); pricier days are left out.
export function buildIberiaReport(
  days: IberiaDay[],
  ceilingAvios: number | null,
  linkParams?: IberiaSearchParams,
): ReportSection {
  const accepted = days.filter((day) => ceilingAvios == null || day.avios <= ceilingAvios);

  if (accepted.length === 0) {
    return { min: null, max: null, days: [], text: "Nenhuma disponibilidade encontrada nesse período." };
  }

  const formattedDays = accepted.map((day) => ({
    date: day.date,
    valueK: Math.round(day.avios / 10) / 100, // 28150 -> 28.15
    ...(linkParams ? { link: iberiaBookingLink(linkParams, day.date) } : {}),
  }));
  const values = formattedDays.map((day) => day.valueK);

  return {
    min: Math.min(...values),
    max: Math.max(...values),
    days: formattedDays,
    text: formatDatesByMonth(formattedDays.map((day) => day.date)),
  };
}

// Why this source reports no seats: `/availability` has `remainingSeats` per
// offer but NO price, and the grid has the day's price without saying which
// flight it belongs to. Joining them would assume the grid's price is the
// fullest flight's, and announcing one flight's seats with another's price is
// the lie `buildSmilesReport` avoids on purpose. Until price and flight can be
// linked by the data, the text carries only dates, as with AA.

// The grid says WHICH days have an award and for how much, nothing about the
// flight, and the flight matters: on the first real GRU→MAD search all 9
// itineraries of the day had a stop, all via Casablanca on Royal Air Maroc,
// taking 14h to 29h. `/availability` tells that. It costs one request per date,
// so it only runs on the days that matter.

export type IberiaFlight = {
  itinerary: number; // position in the day's answer, shared by its cabin combinations
  date: string; // departure date, YYYY-MM-DD
  departureTime: string; // HH:MM
  arrivalDate: string;
  arrivalTime: string;
  origin: string;
  destination: string;
  stops: number;
  connectingAirports: string; // "CMN, BCN"
  durationMinutes: number;
  // One cabin for the whole trip ("BUSINESS"), or one per leg in order when
  // they differ ("ECONOMY + BUSINESS"): each combination is its own flight.
  cabins: string;
  airlines: string; // "AT, IB"
  serviceClasses: string; // rbd per segment
  aircraft: string;
  seats: number; // the lowest leg in this combination: the bottleneck decides
  fare: string; // fareBasis per segment
};

export type FlightFilters = {
  maxStops?: number | null;
  maxDurationMinutes?: number | null;
  airlines?: string[] | null; // accepted IATA codes, e.g. ["IB","I2","VY"]
  // The offers' `bookingClass`: ECONOMY, BUSINESS, PREMIUMTOURIST, FIRST. Only
  // exists at this level; the calendar that produces the dates has no cabin.
  cabins?: string[] | null;
};

type RawOffer = { bookingClass?: string; rbd?: string; remainingSeats?: number; fareBasis?: string };
type RawSegment = {
  departureDateTime?: string;
  arrivalDateTime?: string;
  departure?: { airport?: { code?: string } };
  arrival?: { airport?: { code?: string } };
  flight?: { operationalCarrier?: { code?: string }; aircraft?: { description?: string } };
  offers?: RawOffer[];
};
type RawSlice = {
  departureDateTime?: string;
  arrivalDateTime?: string;
  stopsNumber?: number;
  duration?: number;
  segments?: RawSegment[];
};
type AvailabilityResponse = {
  originDestinations?: { origin?: string; destination?: string; slices?: RawSlice[] }[];
};

const unique = (values: (string | undefined)[]) => [...new Set(values.filter(Boolean) as string[])];

// A day whose answer cannot be read. Not Iberia refusing: retrying and
// reopening the search would spend the quota and still read the same format.
export class IberiaFormatError extends Error {}

type CabinPick = { cabin: string; seats: number; rbd: string; fare: string };

// Buckets of one cabin on a leg (economy G and X) are alternatives, so the
// fullest one is what that cabin offers there.
function cabinsOfSegment(segment: RawSegment, date: string): CabinPick[] {
  if (!Array.isArray(segment.offers)) throw new IberiaFormatError(`Iberia: campo 'offers' ausente num trecho de ${date}.`);
  const byCabin = new Map<string, CabinPick>();
  for (const offer of segment.offers) {
    for (const field of ["bookingClass", "rbd", "fareBasis"] as const) {
      if (typeof offer[field] !== "string" || offer[field] === "") throw new IberiaFormatError(`Iberia: campo '${field}' ausente numa oferta de ${date}.`);
    }
    if (typeof offer.remainingSeats !== "number") throw new IberiaFormatError(`Iberia: campo 'remainingSeats' ausente numa oferta de ${date}.`);
    const current = byCabin.get(offer.bookingClass!);
    if (!current || offer.remainingSeats > current.seats) {
      byCabin.set(offer.bookingClass!, { cabin: offer.bookingClass!, seats: offer.remainingSeats, rbd: offer.rbd!, fare: offer.fareBasis! });
    }
  }
  return [...byCabin.values()];
}

function combinations<T>(lists: T[][]): T[][] {
  return lists.reduce<T[][]>((acc, list) => acc.flatMap((prefix) => list.map((item) => [...prefix, item])), [[]]);
}

// GRU→FCO on 2026-12-12 had business only on the short LHR→FCO leg; counting
// the itinerary as business because one leg had it sold economy as business.
export function flightInCabins(flight: IberiaFlight, cabins: string[]): boolean {
  return flight.cabins.split(" + ").every((cabin) => cabins.includes(cabin));
}

export async function fetchDayFlights(
  page: Page,
  params: IberiaSearchParams,
  date: string,
  authorization: string,
): Promise<IberiaFlight[]> {
  const body = {
    isPetFlight: false,
    slices: [{ origin: params.origin.toUpperCase(), destination: params.destination.toUpperCase(), date }],
    passengers: [{ passengerType: "ADULT", count: String(params.passengers) }],
    marketCode: MARKET,
    preferredCabin: "",
  };

  // From inside the page, like the calendar. Playwright's `context.request`
  // looked sturdier (independent of where the tab is), but `/availability`
  // answers 401 through it even with the same bearer and headers the calendar
  // accepts: something of the session only exists in the tab's context.
  // `ensureOnSearchPage` keeps the tab in the right place, logging in when needed.
  const response = await page.evaluate(
    async ({ body, headers }) => {
      try {
        const result = await fetch("https://ibisservices.iberia.com/api/sse-rpa/rs/v1/availability", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          credentials: "include",
        });
        return { status: result.status, text: await result.text() };
      } catch (error) {
        return { status: -1, text: String(error) };
      }
    },
    { body, headers: iberiaHeaders(authorization, "availability") },
  );

  // 204 means "no flight that day": a legitimate state, an empty list.
  if (response.status === 204) return [];
  // -1 means "the request never came back". It becomes an error: mixing it up
  // with 204 would send "no availability" to the client for a search that never went out.
  if (response.status === -1) {
    // Where the page was matters: "Failed to fetch" with the tab on an error
    // screen is a different story from "Failed to fetch" with the search open.
    throw new Error(
      `Iberia: disponibilidade de ${date} sem resposta (${response.text.slice(0, 100)}). ` +
        `Aba em ${page.url().slice(0, 120)}`,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`Iberia: autorização recusada em ${date} (HTTP ${response.status}).`);
  }
  if (response.status !== 200) {
    throw new Error(`Iberia: disponibilidade de ${date} respondeu HTTP ${response.status}.`);
  }

  return readFlights(response.text, date);
}

function dateTime(value: unknown, field: string, date: string): [string, string] {
  const match = typeof value === "string" ? /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(value) : null;
  if (!match) throw new IberiaFormatError(`Iberia: campo '${field}' ausente ou fora do formato "AAAA-MM-DD HH:MM" na resposta de ${date} (${JSON.stringify(value)}).`);
  return [match[1]!, match[2]!];
}

export function readFlights(text: string, date: string): IberiaFlight[] {
  let body: AvailabilityResponse;
  try {
    body = JSON.parse(text) as AvailabilityResponse;
  } catch {
    throw new IberiaFormatError(`Iberia: disponibilidade de ${date} em formato diferente de JSON.`);
  }
  if (!body.originDestinations) {
    throw new IberiaFormatError(`Iberia: campo 'originDestinations' ausente na resposta de ${date}.`);
  }

  const flights: IberiaFlight[] = [];
  let itineraries = 0;
  for (const originDestination of body.originDestinations) {
    if (!Array.isArray(originDestination.slices)) throw new IberiaFormatError(`Iberia: campo 'slices' ausente na resposta de ${date}.`);
    for (const slice of originDestination.slices) {
      if (!Array.isArray(slice.segments)) throw new IberiaFormatError(`Iberia: campo 'segments' ausente num itinerário de ${date}.`);
      const segments = slice.segments;
      if (segments.length === 0) continue;

      const [departureDate, departureTime] = dateTime(slice.departureDateTime, "departureDateTime", date);
      const [arrivalDate, arrivalTime] = dateTime(slice.arrivalDateTime, "arrivalDateTime", date);
      if (typeof slice.duration !== "number") throw new IberiaFormatError(`Iberia: campo 'duration' ausente num itinerário de ${date}.`);

      const itinerary = {
        itinerary: ++itineraries,
        date: departureDate,
        departureTime,
        arrivalDate,
        arrivalTime,
        origin: segments[0]!.departure?.airport?.code ?? originDestination.origin ?? "",
        destination: segments[segments.length - 1]!.arrival?.airport?.code ?? originDestination.destination ?? "",
        stops: slice.stopsNumber ?? segments.length - 1,
        // Connections are each segment's arrival except the last: the final destination is no stop.
        connectingAirports: segments
          .slice(0, -1)
          .map((segment) => segment.arrival?.airport?.code)
          .filter(Boolean)
          .join(", "),
        durationMinutes: slice.duration,
        airlines: unique(segments.map((segment) => segment.flight?.operationalCarrier?.code)).join(", "),
        aircraft: unique(segments.map((segment) => segment.flight?.aircraft?.description)).join(", "),
      };
      // A leg without offers leaves no combination: the trip has no award seat.
      for (const picks of combinations(segments.map((segment) => cabinsOfSegment(segment, date)))) {
        const legCabins = picks.map((pick) => pick.cabin);
        flights.push({
          ...itinerary,
          cabins: new Set(legCabins).size === 1 ? legCabins[0]! : legCabins.join(" + "),
          serviceClasses: picks.map((pick) => pick.rbd).join(", "),
          seats: Math.min(...picks.map((pick) => pick.seats)),
          fare: picks.map((pick) => pick.fare).join(", "),
        });
      }
    }
  }
  return flights;
}

// Availability requires a logged-in account; the calendar does not. Since
// Iberia's session drops within minutes, you can be "half in": the grid answers
// 200 and the page's own `/availability` answers 401, even when the site makes
// the call. So the detail checks the login FIRST instead of waiting for a
// redirect (on this path there is none, only a denial).
//
// The test is the most direct there is: open the login page. If the form shows
// up we are not logged in; if Iberia sends us away, we are.
export async function ensureLoggedIn(page: Page, onLog: OnLog, onNotice: OnNotice = () => {}): Promise<void> {
  await page
    .goto("https://login.iberia.com/IDY_LoginPage?market=BRpt", { waitUntil: "domcontentloaded", timeout: 60_000 })
    .catch((error: Error) => {
      if (!/ERR_ABORTED/.test(error.message)) throw error;
    });
  await page.waitForTimeout(4000);

  if (!/login\.iberia\.com/.test(page.url())) {
    onLog("Iberia: sessão da Iberia Club válida.");
    return;
  }
  const hasForm = await page
    .locator('input[name="loginPage:theForm:loginEmailInput"], input[type="email"], input[name*="mail" i]')
    .first()
    .isVisible()
    .catch(() => false);
  if (!hasForm) {
    onLog("Iberia: sessão da Iberia Club válida.");
    return;
  }
  await logIn(page, onLog, onNotice);
}

// Iberia redirects the tab on its own to a login.iberia.com re-authorization
// page mid-sweep. With the origin changed, the fetch to `ibisservices` becomes
// cross-origin and the browser cuts it ("Failed to fetch"), which looked like
// the source blocking and was not. Reopening the search fixes it.
async function ensureOnSearchPage(page: Page, params: IberiaSearchParams, date: string, onLog: OnLog, onNotice: OnNotice) {
  if (/^https:\/\/www\.iberia\.com\/flights\//.test(page.url())) return;
  onLog("Iberia: aba fora da página de busca. Reabrindo a busca.");
  await openResultsPage(page, params, date, onLog, onNotice);
}

export function filterFlights(flights: IberiaFlight[], filters: FlightFilters): IberiaFlight[] {
  return flights.filter((flight) => {
    if (filters.maxStops != null && flight.stops > filters.maxStops) return false;
    if (filters.maxDurationMinutes != null && flight.durationMinutes > filters.maxDurationMinutes) return false;
    if (filters.airlines?.length) {
      const flightAirlines = flight.airlines.split(", ").filter(Boolean);
      if (!flightAirlines.every((code) => filters.airlines!.includes(code))) return false;
    }
    if (filters.cabins?.length && !flightInCabins(flight, filters.cabins)) return false;
    return true;
  });
}

export type FailedDay = { date: string; error: string };

// Details the requested days in batches of `/availability`, from inside the tab
// and on the session the calendar just used: the `cheap-flights` pace, but
// through the browser. Measured with `scripts/measure-iberia-batches.ts`: 30 at
// once get cut immediately ("Failed to fetch" on all), batches of 10 in a row
// lose days on the second batch, and batches of 5 every 8s get cut for good
// around day 40. So the default is 1: sequential, no bursts. The rate limiter
// spaces BATCHES, not requests.
//
// A failed batch is retried once after reopening the search (the session drops
// in minutes and reopening logs back in). A batch that fails ENTIRELY twice is
// the site cutting: insisting only prolongs the block, so the rest becomes a
// declared failure and the search comes out partial.
export async function detailDays(
  page: Page,
  params: IberiaSearchParams,
  dates: string[],
  onLog: OnLog = () => {},
  onProgress: OnProgress = () => {},
  shouldStop: ShouldStop = () => false,
  onNotice: OnNotice = () => {},
): Promise<{ flights: IberiaFlight[]; failedDays: FailedDay[] }> {
  const flights: IberiaFlight[] = [];
  const failedDays: FailedDay[] = [];
  if (dates.length === 0) return { flights, failedDays };
  watchAuthorization(page);

  // Without a logged-in account EVERY availability call returns 401: checking
  // once up front saves the whole sweep from failing day by day.
  try {
    await ensureLoggedIn(page, onLog, onNotice);
    await openResultsPage(page, params, dates[0]!, onLog, onNotice);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    onLog(`Iberia: falha ao abrir a busca com login: ${reason}`);
    return { flights, failedDays: dates.map((date) => ({ date, error: reason })) };
  }

  const queryBatch = async (batch: string[]) => {
    await ensureOnSearchPage(page, params, batch[0]!, onLog, onNotice);
    await iberiaRateLimiter.waitTurn();
    const authorization = currentAuthorization(page);
    if (!authorization) throw new Error("página de busca sem chamada com Authorization");
    return Promise.all(
      batch.map(async (date) => {
        try {
          return { date, flights: await fetchDayFlights(page, params, date, authorization) };
        } catch (error) {
          return { date, error: error instanceof Error ? error.message : String(error), format: error instanceof IberiaFormatError };
        }
      }),
    );
  };

  for (let i = 0; i < dates.length; i += DETAIL_BATCH_SIZE) {
    if (shouldStop()) {
      onLog("Detalhamento cancelado. Resultado com os dias já consultados.");
      break;
    }
    let pending = dates.slice(i, i + DETAIL_BATCH_SIZE);
    for (let attempt = 1; attempt <= 2 && pending.length > 0; attempt++) {
      if (attempt === 2) {
        onLog(`${pending.length} dia(s) do lote com falha. Nova tentativa após reabrir a busca.`);
        await page.waitForTimeout(PAUSE_AFTER_FAILURE_MS);
        try {
          await openResultsPage(page, params, pending[0]!, onLog, onNotice);
        } catch (error) {
          onLog(`Falha ao reabrir a busca: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      const batchPending = pending;
      const results = await queryBatch(batchPending).catch((error: unknown) =>
        batchPending.map((date) => ({ date, error: error instanceof Error ? error.message : String(error) })),
      );
      const unreadable = results.find((result) => "format" in result && result.format);
      if (unreadable && "error" in unreadable) {
        const reason = `formato da resposta da Iberia mudou em ${unreadable.date}: ${unreadable.error}`;
        onLog(`Detalhamento interrompido: ${reason}`);
        for (const result of results) if ("flights" in result) flights.push(...result.flights);
        for (const result of results) if ("error" in result) failedDays.push({ date: result.date, error: result.error });
        for (const date of dates.slice(i + DETAIL_BATCH_SIZE)) failedDays.push({ date, error: `não consultado: ${reason}` });
        return { flights, failedDays };
      }
      pending = [];
      for (const result of results) {
        if ("flights" in result) {
          flights.push(...result.flights);
        } else if (attempt === 2) {
          failedDays.push({ date: result.date, error: result.error });
        } else {
          pending.push(result.date);
        }
      }
      if (attempt === 2 && results.every((result) => "error" in result)) {
        const reason = `consultas bloqueadas pela Iberia (lote inteiro com falha em duas tentativas: ${failedDays.at(-1)!.error.slice(0, 100)})`;
        onLog(`Detalhamento interrompido: ${reason}`);
        for (const date of dates.slice(i + DETAIL_BATCH_SIZE)) failedDays.push({ date, error: reason });
        return { flights, failedDays };
      }
    }
    const done = Math.min(i + DETAIL_BATCH_SIZE, dates.length);
    onLog(`Detalhe: ${done} de ${dates.length} dia(s) consultados.`);
    onProgress(done / dates.length);
  }

  return { flights, failedDays };
}
