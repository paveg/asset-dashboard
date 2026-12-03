import { existsSync } from "node:fs";
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { jstDateOf } from "@asset-dashboard/db/domain/calendar";
import { chromium, type BrowserContext, type LaunchOptions, type Page } from "playwright";
import { cardMfIds, type RawPages } from "./build.ts";
import { parseCashFlowPage } from "./parse.ts";

// Drives MoneyForward ME in Chromium and returns the HTML of each page the
// parsers read. The login steps and selectors follow hiroppy/mf-dashboard
// (MIT) and have not been checked against the live site from this repo.

export type Credentials = { email: string; password: string; totp: string | undefined };

// MoneyForward ME and its ID service, or a fake of both on localhost.
export type Origins = { me: string; id: string };

export type BrowserOptions = {
  months: number;
  headed: boolean;
  statePath: string;
  credentials: Credentials;
  // Writes each raw page here as soon as it is read, so a parser failure
  // later in the run still leaves the pages for fixing the parser.
  savePagesTo: string | undefined;
  origins: Origins;
};

type Urls = ReturnType<typeof urlsOf>;

function urlsOf({ me, id }: Origins) {
  return {
    me,
    id,
    home: `${me}/`,
    accounts: `${me}/accounts`,
    cashFlow: `${me}/cf`,
    portfolio: `${me}/bs/portfolio`,
    history: `${me}/bs/history`,
    liability: `${me}/bs/liability`,
    meSignIn: `${me}/sign_in`,
    idSignIn: `${id}/sign_in`,
    idPassword: `${id}/sign_in/password`,
  };
}

// Against the fake MoneyForward on localhost, the browser resolves no other
// host, so nothing a fake page links to can reach the real site.
const LOCAL_ONLY = "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost";

export function launchOptions(origins: Origins, headed: boolean): LaunchOptions {
  const local = new URL(origins.me).hostname === "localhost";
  return { headless: !headed, args: local ? [LOCAL_ONLY] : [] };
}

const SELECTORS = {
  email: 'input[name="mfid_user[email]"]',
  password: 'input[name="mfid_user[password]"]',
  submit: "#submitto",
  otp: 'input[autocomplete="one-time-code"], input[name*="otp"], input[name*="code"]',
  otpSubmit: '#submitto, button:text-is("認証する"), button:text-is("Verify")',
  mePassword: 'input[type="password"]',
  meSignIn: 'button:has-text("Sign in")',
  groupSelect: 'select[name="group_id_hash"]',
  cashFlowTable: "#cf-detail-table",
  cashFlowCsv: "a[href*='/cf/csv']",
  cashFlowPrev: "button.fc-button-prev, span.fc-button-prev",
  cashFlowToday: "button.fc-button-today, span.fc-button-today",
};

// 「グループ選択なし」, under which every account is shown.
const NO_GROUP = "0";

export async function capturePages(options: BrowserOptions): Promise<RawPages> {
  const urls = urlsOf(options.origins);
  const browser = await chromium.launch(launchOptions(options.origins, options.headed));
  try {
    const major = browser.version().split(".")[0];
    const hasSession = existsSync(options.statePath);
    const context = await browser.newContext({
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
      storageState: hasSession ? options.statePath : undefined,
    });
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(30_000);
    const page = await context.newPage();

    if (!(hasSession && (await isLoggedIn(page, urls)))) {
      log("login", { reason: hasSession ? "session expired" : "no session" });
      await login(page, urls, options.credentials, options.headed);
    }
    await saveState(context, options.statePath);

    const keep: KeepPage = options.savePagesTo
      ? (name, html) => writePrivate(options.savePagesTo ?? "", name, html)
      : async () => undefined;
    const pages = await withNoGroup(page, urls, () => readPages(page, urls, options.months, keep));
    await saveState(context, options.statePath);
    return pages;
  } finally {
    await browser.close();
  }
}

type KeepPage = (name: string, html: string) => Promise<void>;

async function readPages(
  page: Page,
  urls: Urls,
  months: number,
  keep: KeepPage,
): Promise<RawPages> {
  await page.goto(urls.home, { waitUntil: "domcontentloaded" });
  await page.locator(".facilities.accounts-list").first().waitFor({ state: "attached" });
  const home = await page.content();
  await keep("home.html", home);

  await page.goto(urls.portfolio, { waitUntil: "domcontentloaded" });
  await page.locator("h1.heading-normal").first().waitFor({ state: "visible" });
  const portfolio = await page.content();
  await keep("portfolio.html", portfolio);

  // The table under the default range already lists every month end.
  await page.goto(urls.history, { waitUntil: "domcontentloaded" });
  await page.locator("table.table-bordered").first().waitFor({ state: "attached" });
  const history = await page.content();
  await keep("history.html", history);

  await page.goto(urls.liability, { waitUntil: "domcontentloaded" });
  await page.locator("table.table-det").first().waitFor({ state: "attached" });
  const liability = await page.content();
  await keep("liability.html", liability);

  const cashFlowMonths = await readCashFlow(page, urls, months, keep);

  const cardDetails: RawPages["cardDetails"] = [];
  for (const mfId of cardMfIds(home)) {
    const expectedPath = `/accounts/show/${encodeURIComponent(mfId)}`;
    const response = await page.goto(`${urls.me}${expectedPath}`, {
      waitUntil: "domcontentloaded",
    });
    if (!response?.ok() || new URL(page.url()).pathname !== expectedPath) {
      throw new Error(`card ${cardDetails.length + 1}: detail page did not open`);
    }
    const html = await page.content();
    await keep(`card-${cardDetails.length}.html`, html);
    cardDetails.push({ mfId, html });
  }

  log("captured", { cashFlowMonths: cashFlowMonths.length, cards: cardDetails.length });
  return { home, portfolio, history, liability, cashFlowMonths, cardDetails };
}

// /cf opens on the period last viewed, so it first returns to today's period,
// then steps back one period at a time.
async function readCashFlow(
  page: Page,
  urls: Urls,
  months: number,
  keep: KeepPage,
): Promise<string[]> {
  await page.goto(urls.cashFlow, { waitUntil: "domcontentloaded" });
  await page.locator(SELECTORS.cashFlowTable).waitFor({ state: "visible" });

  const today = jstDateOf(new Date());
  const first = await page.content();
  await keep("cf-first.html", first);
  const shown = parseCashFlowPage(first);
  if (!(shown.start <= today && today <= shown.end)) {
    await switchCashFlowPeriod(page, SELECTORS.cashFlowToday);
  }

  const pages: string[] = [];
  for (let index = 0; index < months; index++) {
    const html = await page.content();
    await keep(`cf-${index}.html`, html);
    pages.push(html);
    if (index < months - 1) await switchCashFlowPeriod(page, SELECTORS.cashFlowPrev);
  }
  return pages;
}

async function switchCashFlowPeriod(page: Page, button: string): Promise<void> {
  const before = await page.locator(SELECTORS.cashFlowCsv).first().getAttribute("href");
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/cf/fetch") && response.ok()),
    page.locator(button).first().click(),
  ]);
  await page.waitForFunction(
    ([selector, previous]) => document.querySelector(selector)?.getAttribute("href") !== previous,
    [SELECTORS.cashFlowCsv, before] as const,
  );
}

// MoneyForward shows only the selected group's accounts. Read with no group
// selected and put the user's group back afterwards.
async function withNoGroup<T>(page: Page, urls: Urls, read: () => Promise<T>): Promise<T> {
  await page.goto(urls.home, { waitUntil: "domcontentloaded" });
  const select = page.locator(SELECTORS.groupSelect);
  const original = (await select.count()) > 0 ? await select.inputValue() : NO_GROUP;
  if (original === NO_GROUP) return read();

  await selectGroup(page, urls, NO_GROUP);
  try {
    return await read();
  } finally {
    await selectGroup(page, urls, original);
  }
}

async function selectGroup(page: Page, urls: Urls, value: string): Promise<void> {
  await page.goto(urls.home, { waitUntil: "domcontentloaded" });
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.locator(SELECTORS.groupSelect).selectOption({ value }),
  ]);
  if ((await page.locator(SELECTORS.groupSelect).inputValue()) !== value) {
    throw new Error("group switch did not apply");
  }
}

async function isLoggedIn(page: Page, urls: Urls): Promise<boolean> {
  await page.goto(urls.accounts, { waitUntil: "domcontentloaded" });
  await waitForUrlChange(page);
  const current = new URL(page.url());
  return current.origin === urls.me && current.pathname.startsWith("/accounts");
}

async function waitForUrlChange(page: Page, timeout = 2000): Promise<void> {
  const initial = page.url();
  await page.waitForURL((url) => url.toString() !== initial, { timeout }).catch(() => undefined);
}

// A Playwright error can quote a filled value or a visited URL. run.ts
// redacts the credentials (also URL-encoded) from every error, and the waits
// below report origin and path only.
async function login(
  page: Page,
  urls: Urls,
  credentials: Credentials,
  headed: boolean,
): Promise<void> {
  await page.goto(urls.idSignIn, { waitUntil: "domcontentloaded" });
  // A saved state can still hold a live ID login while the ME one expired.
  // ID then sends /sign_in on to /me, with no form to fill.
  const idSignedIn = await page
    .waitForURL((url) => !url.pathname.startsWith("/sign_in"), { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (idSignedIn) {
    log("login", { step: "ID session still valid" });
  } else {
    await signInToId(page, urls, credentials, headed);
  }
  await signInToMe(page, urls, credentials);
}

async function signInToId(
  page: Page,
  urls: Urls,
  credentials: Credentials,
  headed: boolean,
): Promise<void> {
  await page.locator(SELECTORS.email).fill(credentials.email);
  await page.locator(SELECTORS.submit).click();
  await page.locator(SELECTORS.password).fill(credentials.password);
  await page.locator(SELECTORS.submit).click();

  const otpInput = page.locator(SELECTORS.otp).first();
  const otpRequired = await otpInput
    .waitFor({ state: "visible", timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (otpRequired && !credentials.totp) {
    const heading = (
      await page
        .locator("h1, h2")
        .first()
        .textContent()
        .catch(() => null)
    )?.trim();
    if (!headed) {
      throw new Error(
        `MoneyForward asked for a one-time password (${heading ?? "no heading"}); set MF_TOTP or log in once with --headed`,
      );
    }
    // Lets the user type an emailed or app code in the window; the saved
    // session then carries later runs.
    log("login", { step: "type the code in the browser window" });
    await otpInput.waitFor({ state: "hidden", timeout: 180_000 });
  } else if (otpRequired && credentials.totp) {
    log("login", { step: "one-time password" });
    await otpInput.fill(credentials.totp);
    await page.locator(SELECTORS.otpSubmit).first().click();
    const rejected = await otpInput
      .waitFor({ state: "hidden", timeout: 10_000 })
      .then(() => false)
      .catch(() => true);
    if (rejected) {
      throw new Error(
        "MoneyForward did not accept the one-time password. op run reads it once at start, so it may have expired; run again.",
      );
    }
  }

  // The ID sign-in ends on id.moneyforward.com/me. Starting the ME sign-in
  // before that redirect lands aborts it, so wait for it first.
  await waitForPage(
    page,
    "ID sign-in",
    (url) => url.origin === urls.id && !url.pathname.startsWith("/sign_in"),
    30_000,
  );
}

async function signInToMe(page: Page, urls: Urls, credentials: Credentials): Promise<void> {
  await page.goto(urls.meSignIn, { waitUntil: "commit" }).catch((error: unknown) => {
    if (!String(error).includes("ERR_ABORTED")) throw error;
  });
  await waitForPage(
    page,
    "ME sign-in",
    (url) =>
      url.href.includes("account_selector") ||
      url.href.startsWith(urls.idPassword) ||
      (url.origin === urls.me && !url.href.startsWith(urls.meSignIn)),
    30_000,
  );

  if (page.url().includes("account_selector")) {
    const buttons = page.locator("button");
    await buttons.first().waitFor({ state: "visible" });
    const labels = await buttons.allTextContents();
    const index = labels.findIndex(
      (label) =>
        label.includes(credentials.email) ||
        label.includes("メールアドレスでログイン") ||
        label.includes("Sign in with email"),
    );
    if (index < 0) throw new Error("account selector: no button for this account");
    await buttons.nth(index).click();
    await waitForPage(
      page,
      "account selector",
      (url) => url.href.startsWith(urls.idPassword) || url.origin === urls.me,
      15_000,
    );
  }

  if (page.url().startsWith(urls.idPassword)) {
    await page.locator(SELECTORS.mePassword).first().fill(credentials.password);
    await page.locator(SELECTORS.meSignIn).click();
    await waitForPage(page, "ME password", (url) => url.origin === urls.me, 30_000);
  }

  if (!(await isLoggedIn(page, urls))) {
    throw new Error("login did not reach MoneyForward ME");
  }
  log("login", { step: "done" });
}

// Playwright's own timeout message lists every URL visited during the wait,
// query strings included, which can carry the email or a token. This reports
// where the page stopped, as origin and path only.
async function waitForPage(
  page: Page,
  step: string,
  reached: (url: URL) => boolean,
  timeout: number,
): Promise<void> {
  await page.waitForURL(reached, { timeout }).catch(() => {
    throw new Error(`${step} stopped at ${pathOf(page.url())}`);
  });
}

// The session holds cookies that log in as the user, so only the user may
// read it. It is written whole, then renamed into place.
async function saveState(context: BrowserContext, file: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(await context.storageState()), { mode: 0o600 });
  await chmod(temporary, 0o600);
  await rename(temporary, file);
}

// Origin and path only: query strings can carry tokens.
// Writes a file only the user may read, replacing one that was readable by
// others. A directory it creates is 0700; an existing one keeps its mode.
async function writePrivate(directory: string, name: string, content: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, name);
  await writeFile(file, content, { mode: 0o600 });
  await chmod(file, 0o600);
}

function pathOf(href: string): string {
  const url = new URL(href);
  return `${url.origin}${url.pathname}`;
}

function log(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, source: "moneyforward", ...fields }));
}
