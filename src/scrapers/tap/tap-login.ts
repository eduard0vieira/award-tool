import type { Page } from "playwright";
import type { OnLog } from "../../core/common.ts";

const LOGIN_FIELD = "input#login";
const PASSWORD_FIELD = 'input[type="password"]';
const LOGIN_BUTTON = "button.login-action";
const LOGIN_WAIT_MS = Number(process.env.TAP_LOGIN_WAIT_MS) || 5 * 60_000;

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
  // The dark filter outlives the banner and swallows every click on the page.
  await page.evaluate(() => document.querySelectorAll(".onetrust-pc-dark-filter").forEach((element) => element.remove()));
  onLog("TAP: cookies não essenciais recusados.");
}

export async function isPayWithMilesOn(page: Page): Promise<boolean> {
  return page.locator("#pay-miles").first().isChecked().catch(() => false);
}

// On the results page, Pay with Miles opens the login form when nobody is
// signed in; signed in, it just re-runs the search in miles.
export async function turnOnPayWithMiles(page: Page, onLog: OnLog) {
  await declineCookies(page, onLog);
  if (await isPayWithMilesOn(page)) return;
  await page.getByRole("button", { name: /Modify/ }).first().click({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.locator("label").filter({ hasText: "Pay with Miles" }).first().click({ timeout: 15_000 });
  await page.waitForTimeout(2000);
}

// No form on screen does not prove a session: a Pay with Miles click that did
// not land also shows none. The caller proves it by a miles answer.
export async function logInIfAsked(page: Page, onLog: OnLog) {
  const form = page.locator(LOGIN_FIELD).first();
  if (!(await form.isVisible().catch(() => false))) {
    onLog("TAP: formulário de login não apareceu.");
    return;
  }
  const email = process.env.TAP_EMAIL;
  const password = process.env.TAP_PASSWORD;
  if (!email || !password) {
    throw new Error("TAP: login exigido e TAP_EMAIL/TAP_PASSWORD ausentes no .env.");
  }
  onLog("TAP: entrando na conta Miles&Go.");
  await form.fill(email);
  await page.locator(PASSWORD_FIELD).first().fill(password);
  await page.locator(LOGIN_BUTTON).first().click({ timeout: 10_000 });

  // A code or a captcha stops the login for a person; the window waits for them.
  const deadline = Date.now() + LOGIN_WAIT_MS;
  let warned = false;
  while (Date.now() < deadline) {
    await page.waitForTimeout(2000);
    if (!(await form.isVisible().catch(() => false))) {
      onLog("TAP: login concluído.");
      return;
    }
    if (!warned && Date.now() > deadline - LOGIN_WAIT_MS + 15_000) {
      const message = await page.locator(".login-error, .error-message, [role=alert]").first().innerText().catch(() => "");
      onLog(`TAP: login parado na tela${message ? ` (${message.trim()})` : ""}. Esperando alguém concluir na janela do bot.`);
      warned = true;
    }
  }
  throw new Error(`TAP: login não concluído em ${Math.round(LOGIN_WAIT_MS / 60_000)} min.`);
}
