import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTwin, type Twin } from "../twin/server.ts";
import { day1, day2, day3, LOGIN } from "../twin/scenarios.ts";

// The crawler, run as `run.ts --source moneyforward` against the fake
// MoneyForward (test/twin), ingesting into the dashboard's worker under
// wrangler dev on a fresh local D1. Each test is one day of the scenarios
// in test/twin/scenarios.ts, in order, and checks what the dashboard's API
// then answers against values worked out by hand from the scenario.

const CRAWLER = fileURLToPath(new URL("../../", import.meta.url));
const WEB = fileURLToPath(new URL("../../../web/", import.meta.url));
const WRANGLER = path.join(
  path.dirname(createRequire(path.join(WEB, "package.json")).resolve("wrangler/package.json")),
  "bin/wrangler.js",
);
const WORKER_CONFIG = path.join(WEB, "test/e2e/wrangler.jsonc");

// 09:00 JST on each day.
const NOW = {
  day1: "2026-12-03T00:00:00.000Z",
  day2: "2026-12-04T00:00:00.000Z",
  day3: "2026-12-07T00:00:00.000Z",
};

let directory: string;
let twin: Twin;
let worker: { url: string; process: ChildProcess; output: () => string };

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "asset-dashboard-e2e-"));
  twin = await startTwin(day1, { group: "g1", cashFlowMonth: "2026-10" });
  worker = await startWorker(path.join(directory, "d1"));
});

afterAll(async () => {
  worker?.process.kill();
  await twin?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

function run(command: string[], options: { env?: NodeJS.ProcessEnv; cwd?: string } = {}) {
  const child = spawn(process.execPath, command, {
    cwd: options.cwd ?? CRAWLER,
    env: options.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<{ code: number | null; output: string }>((resolve) =>
    child.on("exit", (code) => resolve({ code, output })),
  );
  return { child, exited, output: () => output };
}

// Only what the tools need: no MF_* or Cloudflare setting of the shell
// reaches the crawler or wrangler. Wrangler would otherwise reach the
// network on its own: miniflare fetches Request.cf from
// workers.cloudflare.com, and the banner checks npm for a newer wrangler.
const BASE_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
  WRANGLER_SEND_METRICS: "false",
  CLOUDFLARE_CF_FETCH_ENABLED: "false",
  WRANGLER_HIDE_BANNER: "true",
};

// Run from the test's own empty directory, where miniflare would cache a
// fetched Request.cf (.wrangler/cache/cf.json), so a fetch leaves a trace.
const wrangler = (args: string[]) => run([WRANGLER, ...args], { env: BASE_ENV, cwd: directory });

// miniflare's trace of reaching for Request.cf: the cached file when the
// fetch succeeded, its warning when it failed.
async function cloudflareFetches(output: string): Promise<string[]> {
  const cached = await readdir(directory, { recursive: true });
  return [
    ...cached.filter((file) => path.basename(file) === "cf.json"),
    ...output.split("\n").filter((line) => line.includes("Request.cf")),
  ];
}

async function startWorker(persistTo: string) {
  const migrate = await wrangler([
    "d1",
    "migrations",
    "apply",
    "DB",
    "--local",
    "--config",
    WORKER_CONFIG,
    "--persist-to",
    persistTo,
  ]).exited;
  if (migrate.code !== 0) throw new Error(`migrations failed:\n${migrate.output}`);

  const port = await freePort();
  const dev = wrangler([
    "dev",
    "--config",
    WORKER_CONFIG,
    "--ip",
    "127.0.0.1",
    "--port",
    String(port),
    "--inspector-port",
    String(await freePort()),
    "--persist-to",
    persistTo,
    "--show-interactive-dev-session=false",
  ]);
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 120; attempt++) {
    const ready = await fetch(`${url}/api/banks`)
      .then((response) => response.ok)
      .catch(() => false);
    if (ready) return { url, process: dev.child, output: () => migrate.output + dev.output() };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  dev.child.kill();
  throw new Error(`wrangler dev did not start:\n${dev.output()}`);
}

async function crawl(now: string, months = 4) {
  const { exited } = run(
    [
      "--import",
      "./test/e2e/clock.ts",
      "src/run.ts",
      "--source",
      "moneyforward",
      "--months",
      String(months),
    ],
    {
      env: {
        ...BASE_ENV,
        E2E_NOW: now,
        MF_EMAIL: LOGIN.email,
        MF_PASSWORD: LOGIN.password,
        MF_TOTP: LOGIN.totp,
        MF_STATE_PATH: path.join(directory, "state.json"),
        MF_ME_ORIGIN: twin.me,
        MF_ID_ORIGIN: twin.id,
        ASSET_DASHBOARD_URL: worker.url,
      },
    },
  );
  const { code, output } = await exited;
  if (code !== 0) throw new Error(`crawler exited with ${code}:\n${output}`);
  return output;
}

async function api(now: string, route: string, put?: unknown): Promise<unknown> {
  const response = await fetch(`${worker.url}${route}`, {
    method: put === undefined ? "GET" : "PUT",
    body: put === undefined ? undefined : JSON.stringify(put),
    headers: { "Content-Type": "application/json", "X-E2E-Now": now },
  });
  if (!response.ok) throw new Error(`${route}: ${response.status} ${await response.text()}`);
  return response.json();
}

const transactionListSchema = v.object({
  transactions: v.array(v.object({ externalId: v.string() })),
});

// When a month's 明細 were last read, as the 明細 screen's pill shows it.
async function readAt(now: string, month: string) {
  const list = v.parse(
    v.object({ readAt: v.nullable(v.string()) }),
    await api(now, `/api/transactions?month=${month}`),
  );
  return list.readAt;
}

// The ids of a month's 明細, newest first.
async function transactionIds(now: string, query: string) {
  const list = v.parse(transactionListSchema, await api(now, `/api/transactions?${query}`));
  return list.transactions.map((row) => row.externalId);
}

function eventsSince(start: number) {
  return twin.events.slice(start);
}

const bank = { externalId: "mf-bank-1", name: "ツイン銀行", institution: "ツイン銀行" };
const cardA = { externalId: "mf-card-a", name: "ツインカードA", institution: "ツインカードA" };
const cardB = { externalId: "mf-card-b", name: "ツインカードB", institution: "ツインカードB" };
const sec = { externalId: "mf-sec-1", name: "ツイン証券", institution: "ツイン証券" };

const cardABilling = { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 };

// What ツイン銀行 pays from its 500,000:
// 12-10 カードA, 10/16-11/15: -3,000 -7,000 and the -4,000 積立 it bills
//       (the -9,999 is 計算対象外)
// 12-15 水道料金, the largest of September through November
// 12-28 カードB as scraped, for November (the month before)
// 12-31 オートローン, due on 末日
//  1-11 カードA, 11/16-12/15: -5,000 +1,000 -2,000 (the +500 is 計算対象外),
//       due 1/10, a Sunday; still open through day 3
//  1-15 水道料金 again
// The loan's 1/31 is a Sunday, so it moves to 2/1, after the window.
const cardAForNovember = {
  kind: "card_withdrawal",
  card: cardA,
  statementMonth: "2026-11",
  basis: { kind: "estimated", periodStart: "2026-10-16", periodEnd: "2026-11-15", open: false },
  date: "2026-12-10",
  accountExternalId: "mf-bank-1",
  amount: -14_000,
  description: "ツインカードA",
};
const cardBForNovember = {
  kind: "card_withdrawal",
  card: cardB,
  statementMonth: "2026-11",
  basis: { kind: "confirmed" },
  date: "2026-12-28",
  accountExternalId: "mf-bank-1",
  amount: -25_000,
  description: "ツインカードB",
};
const loanInDecember = {
  kind: "loan_repayment",
  categoryMinor: "自動車ローン",
  lastPaymentDate: "2026-11-30",
  history: {
    months: 3,
    first: "2026-09-30",
    last: "2026-11-30",
    least: 35_000,
    most: 35_000,
    payments: ["mf-loan-09", "mf-loan-10", "mf-loan-11"],
  },
  date: "2026-12-31",
  accountExternalId: "mf-bank-1",
  amount: -35_000,
  description: "オートローン",
};
const waterBillOn = (date: string) => ({
  kind: "periodic",
  accountExternalId: "mf-bank-1",
  transferAccountExternalId: null,
  categoryMinor: "水道代",
  history: {
    months: 3,
    first: "2026-09-15",
    last: "2026-11-16",
    least: 2_233,
    most: 3_300,
    payments: ["mf-water-09", "mf-water-10", "mf-water-11"],
  },
  date,
  amount: -3_300,
  description: "水道料金",
});
const cardAForDecember = {
  kind: "card_withdrawal",
  card: cardA,
  statementMonth: "2026-12",
  basis: { kind: "estimated", periodStart: "2026-11-16", periodEnd: "2026-12-15", open: true },
  date: "2027-01-11",
  accountExternalId: "mf-bank-1",
  amount: -6_000,
  description: "ツインカードA",
};

// The forecast from a day through January, of the one bank, whose lowest
// balance is its last.
// Card B's bills cover too few months to infer its billing rule, so it is
// listed as left out while it was used lately.
function forecastFrom(
  from: string,
  events: { date: string; balanceAfter: number }[],
  excludedCards: unknown[] = [{ card: cardB, reason: "few-withdrawals" }],
) {
  const last = events.at(-1);
  const scope = {
    effectiveFrom: from,
    startBalance: 500_000,
    endBalance: last?.balanceAfter,
    minBalance: last?.balanceAfter,
    minDate: last?.date,
    floor: 0,
    floorBreachDate: null,
    events,
  };
  return {
    from,
    to: "2027-01-31",
    total: scope,
    banks: [{ account: bank, balanceDate: from, ...scope }],
    unmappedCards: [],
    excludedCards,
    suggestions: [],
  };
}

// /bs/portfolio of every day: 500,000 in the bank, and 30,000 in cash, a
// 300,000 fund and 120,000 of stock at the 証券 account.
function assetsOn(date: string) {
  return {
    date,
    oldestDate: date,
    total: 950_000,
    byCategory: [
      { category: "預金・現金", amount: 530_000 },
      { category: "投資信託", amount: 300_000 },
      { category: "株式(現物)", amount: 120_000 },
    ],
  };
}

// December so far: ATM, a transfer, and カードA's -2,000 filed under one
// category.
function decemberSummary(categoryMajor: string) {
  return {
    month: "2026-12",
    income: 0,
    expense: 2_000,
    net: -2_000,
    byCategory: [{ categoryMajor, categoryMinor: null, amount: -2_000 }],
  };
}

describe("the crawler against the fake MoneyForward", () => {
  it("runs wrangler without reaching Cloudflare", async () => {
    expect(await cloudflareFetches(worker.output())).toEqual([]);
  });

  it("day 1: logs in with a one-time password and reads every page under no group", async () => {
    const start = twin.events.length;
    await crawl(NOW.day1);

    expect(eventsSince(start)).toEqual([
      "id:email",
      "id:password",
      "id:otp",
      "me:session",
      "me:group=0",
      // /cf opened on October; today's period first, then back a month at a time.
      "me:cf-today=2026-12",
      "me:cf-prev=2026-11",
      "me:cf-prev=2026-10",
      "me:cf-prev=2026-09",
      "me:group=g1",
    ]);
    expect(twin.state.group).toBe("g1");
  });

  it("day 1: each card's settlement bank is the bank that paid it by transfer", async () => {
    expect(await api(NOW.day1, "/api/card-settlements")).toEqual([
      {
        card: cardA,
        bank: { externalId: "mf-bank-1", source: "derived" },
        billing: { source: "none", reason: "few-withdrawals" },
      },
      {
        card: cardB,
        bank: { externalId: "mf-bank-1", source: "derived" },
        billing: { source: "none", reason: "few-withdrawals" },
      },
    ]);
  });

  it("day 1: the forecast holds the estimated, scraped, loan and bill withdrawals", async () => {
    await api(NOW.day1, "/api/card-settlements/mf-card-a", {
      bankExternalId: "mf-bank-1",
      billing: cardABilling,
    });
    expect(await api(NOW.day1, "/api/cash-forecast")).toEqual(
      forecastFrom("2026-12-03", [
        { ...cardAForNovember, balanceAfter: 486_000 },
        { ...waterBillOn("2026-12-15"), balanceAfter: 482_700 },
        { ...cardBForNovember, balanceAfter: 457_700 },
        { ...loanInDecember, balanceAfter: 422_700 },
        { ...cardAForDecember, balanceAfter: 416_700 },
        { ...waterBillOn("2027-01-15"), balanceAfter: 413_400 },
      ]),
    );
  });

  it("day 1: the deposits and holdings of every account, the 証券 one's included", async () => {
    expect(await api(NOW.day1, "/api/assets")).toEqual(assetsOn("2026-12-03"));
    // 投資信託 cost 250,000 and 株式 150,000.
    expect(await api(NOW.day1, "/api/holdings")).toEqual({
      date: "2026-12-03",
      total: {
        value: 420_000,
        cost: 400_000,
        gain: 20_000,
        gainRate: 20_000 / 400_000,
        dailyChange: 500,
      },
      holdings: [
        {
          date: "2026-12-03",
          externalId: "mf-sec-1-投資信託-ツイン世界株ファンド",
          name: "ツイン世界株ファンド",
          kind: "投資信託",
          account: sec,
          value: 300_000,
          cost: 250_000,
          dailyChange: 2_000,
          gain: 50_000,
          gainRate: 50_000 / 250_000,
          weight: 300_000 / 420_000,
        },
        {
          date: "2026-12-03",
          externalId: "mf-sec-1-株式-9999",
          name: "ツイン商事",
          kind: "株式",
          account: sec,
          value: 120_000,
          cost: 150_000,
          dailyChange: -1_500,
          gain: -30_000,
          gainRate: -30_000 / 150_000,
          weight: 120_000 / 420_000,
        },
      ],
    });
  });

  it("day 1: each month's income and spending by category, the salary over 100,000 included", async () => {
    // November, but transfers and the 計算対象外 -9,999 and +500.
    expect(await api(NOW.day1, "/api/summary?month=2026-11")).toEqual({
      month: "2026-11",
      income: 301_000,
      expense: 109_810,
      net: 191_190,
      byCategory: [
        { categoryMajor: "自動車", categoryMinor: null, amount: -70_000 },
        { categoryMajor: "趣味・娯楽", categoryMinor: null, amount: -25_000 },
        { categoryMajor: "日用品", categoryMinor: null, amount: -7_000 },
        { categoryMajor: "食費", categoryMinor: null, amount: -4_000 },
        { categoryMajor: "水道・光熱費", categoryMinor: null, amount: -2_810 },
        { categoryMajor: "収入", categoryMinor: "給与", amount: 300_000 },
      ],
    });
    expect(await api(NOW.day1, "/api/summary?month=2026-12")).toEqual(decemberSummary("交通費"));
  });

  it("day 1: the 明細 of every account, the 計算対象外 rows flagged", async () => {
    expect(await transactionIds(NOW.day1, "month=2026-12&account=mf-emoney-1")).toEqual([
      "mf-em-1202",
    ]);
    expect(await api(NOW.day1, "/api/transactions?month=2026-11&account=mf-bank-1")).toMatchObject({
      moneyforwardUrl: "https://moneyforward.com/cf?from=2026/11/01&month=11&year=2026",
      transactions: expect.arrayContaining([
        // An incoming transfer whose other side is 未設定, filed under its
        // own account.
        expect.objectContaining({
          externalId: "mf-in-11",
          amount: 5_000,
          isTransfer: true,
          account: { externalId: "mf-bank-1", name: "ツイン銀行", type: "bank" },
          counterpart: null,
        }),
        expect.objectContaining({
          externalId: "mf-charge-11",
          counterpart: { externalId: "mf-emoney-1", name: "ツイン電子マネー", type: "emoney" },
        }),
      ]),
    });
    expect(await transactionIds(NOW.day1, "month=2026-11&account=mf-bank-1")).not.toContain(
      "mf-bank-ex-11",
    );
    expect(
      await api(NOW.day1, "/api/transactions?month=2026-11&account=mf-bank-1&includeExcluded=true"),
    ).toMatchObject({
      transactions: expect.arrayContaining([
        expect.objectContaining({ externalId: "mf-bank-ex-11", excluded: true }),
      ]),
    });
  });

  it("day 1: the balance sheet sets the latest assets against the liabilities", async () => {
    expect(await api(NOW.day1, "/api/balance-sheet")).toEqual({
      assets: {
        date: "2026-12-03",
        total: 830_000,
        byCategory: [
          { category: "預金・現金", amount: 530_000 },
          { category: "投資信託", amount: 300_000 },
        ],
      },
      liabilities: {
        date: "2026-12-03",
        total: 1_231_000,
        byCategory: [
          {
            category: "自動車ローン",
            total: 1_200_000,
            items: [{ name: "オートローン", institution: "ツイン銀行", amount: 1_200_000 }],
          },
          {
            category: "クレジットカード利用残高",
            total: 31_000,
            items: [
              { name: "ご利用残高", institution: "ツインカードB", amount: 25_000 },
              { name: "ご利用残高", institution: "ツインカードA", amount: 6_000 },
            ],
          },
        ],
      },
      netWorth: -401_000,
    });
  });

  it("day 1: the net worth history keeps each month's last date, not December's future end", async () => {
    expect(await api(NOW.day1, "/api/net-worth-history")).toEqual([
      {
        month: "2026-10",
        date: "2026-10-31",
        total: 760_000,
        byCategory: [
          { category: "預金・現金", amount: 480_000 },
          { category: "投資信託", amount: 280_000 },
        ],
      },
      {
        month: "2026-11",
        date: "2026-11-30",
        total: 800_000,
        byCategory: [
          { category: "預金・現金", amount: 510_000 },
          { category: "投資信託", amount: 290_000 },
        ],
      },
      {
        month: "2026-12",
        date: "2026-12-03",
        total: 830_000,
        byCategory: [
          { category: "預金・現金", amount: 530_000 },
          { category: "投資信託", amount: 300_000 },
        ],
      },
    ]);
  });

  it("day 2: with nothing owed, the balance sheet shows no liabilities as of that day", async () => {
    twin.setScenario(day2);
    const start = twin.events.length;
    await crawl(NOW.day2);
    expect(eventsSince(start).filter((event) => event.startsWith("id:"))).toEqual([]);

    expect(await api(NOW.day2, "/api/balance-sheet")).toEqual({
      assets: {
        date: "2026-12-04",
        total: 833_000,
        byCategory: [
          { category: "預金・現金", amount: 532_000 },
          { category: "投資信託", amount: 301_000 },
        ],
      },
      liabilities: { date: "2026-12-04", total: 0, byCategory: [] },
      netWorth: 833_000,
    });
  });

  it("day 2: reading the same transactions again changes no total", async () => {
    expect(await api(NOW.day2, "/api/card-settlements")).toEqual([
      {
        card: cardA,
        bank: { externalId: "mf-bank-1", source: "configured" },
        billing: { source: "configured", rule: cardABilling },
      },
      {
        card: cardB,
        bank: { externalId: "mf-bank-1", source: "derived" },
        billing: { source: "none", reason: "few-withdrawals" },
      },
    ]);
    expect(await api(NOW.day2, "/api/cash-forecast")).toEqual(
      forecastFrom("2026-12-04", [
        { ...cardAForNovember, balanceAfter: 486_000 },
        { ...waterBillOn("2026-12-15"), balanceAfter: 482_700 },
        { ...cardBForNovember, balanceAfter: 457_700 },
        { ...loanInDecember, balanceAfter: 422_700 },
        { ...cardAForDecember, balanceAfter: 416_700 },
        { ...waterBillOn("2027-01-15"), balanceAfter: 413_400 },
      ]),
    );
    expect(await api(NOW.day2, "/api/assets")).toEqual(assetsOn("2026-12-04"));
  });

  it("day 2: a transaction filed under another category moves to it", async () => {
    expect(await api(NOW.day2, "/api/summary?month=2026-12")).toEqual(decemberSummary("食費"));
  });

  it("day 2: a transaction gone from MoneyForward is gone from the copy", async () => {
    expect(await transactionIds(NOW.day2, "month=2026-12&account=mf-emoney-1")).toEqual([]);
    expect(await transactionIds(NOW.day2, "month=2026-11&account=mf-emoney-1")).toEqual([
      "mf-em-1119",
      "mf-charged-11",
    ]);
  });

  it("day 3: an expired ME session signs in again through the live ID session", async () => {
    twin.setScenario(day3);
    twin.expireMeSessions();
    const start = twin.events.length;
    // December and November only, so September's water bill, gone from
    // MoneyForward, is in a month this run does not read.
    await crawl(NOW.day3, 2);

    expect(eventsSince(start).filter((event) => /^(id|me):(?!cf|group)/.test(event))).toEqual([
      // The session check: /accounts without an ME session leads, through
      // the ID service, to its account selector.
      "id:account-selector",
      "id:session-reused",
      "id:account-selector",
      "me:session",
    ]);
    expect(await api(NOW.day3, "/api/balance-sheet")).toEqual({
      assets: {
        date: "2026-12-07",
        total: 845_000,
        byCategory: [
          { category: "預金・現金", amount: 540_000 },
          { category: "投資信託", amount: 305_000 },
        ],
      },
      liabilities: {
        date: "2026-12-07",
        total: 3_000,
        byCategory: [
          {
            category: "クレジットカード利用残高",
            total: 3_000,
            items: [{ name: "ご利用残高", institution: "ツインカードA", amount: 3_000 }],
          },
        ],
      },
      netWorth: 842_000,
    });
  });

  // Day 2 read September through December, and day 3 November and December.
  it("day 3: each month's copy is as old as the run that last read it", async () => {
    expect(await readAt(NOW.day3, "2026-09")).toMatch(/^2026-12-04T/);
    expect(await readAt(NOW.day3, "2026-11")).toMatch(/^2026-12-07T/);
    expect(await readAt(NOW.day3, "2026-08")).toBeNull();
  });

  // The forecast's water bill still reads September's 2,233 as the least.
  it("day 3: a withdrawal gone from its card's page leaves the forecast", async () => {
    // Card B's purchase lately is now 計算対象外, so it is no longer listed.
    expect(await api(NOW.day3, "/api/cash-forecast")).toEqual(
      forecastFrom(
        "2026-12-07",
        [
          { ...cardAForNovember, balanceAfter: 486_000 },
          { ...waterBillOn("2026-12-15"), balanceAfter: 482_700 },
          { ...loanInDecember, balanceAfter: 447_700 },
          { ...cardAForDecember, balanceAfter: 441_700 },
          { ...waterBillOn("2027-01-15"), balanceAfter: 438_400 },
        ],
        [],
      ),
    );
  });

  it("day 3: a transaction marked 計算対象外 leaves the totals and stays in the copy", async () => {
    // November less カードB's 25,000 of travel.
    expect(await api(NOW.day3, "/api/summary?month=2026-11")).toMatchObject({
      income: 301_000,
      expense: 84_810,
    });
    expect(await transactionIds(NOW.day3, "month=2026-11&account=mf-card-b")).not.toContain(
      "mf-b-1112",
    );
    expect(
      await api(NOW.day3, "/api/transactions?month=2026-11&account=mf-card-b&includeExcluded=true"),
    ).toMatchObject({
      transactions: expect.arrayContaining([
        expect.objectContaining({ externalId: "mf-b-1112", amount: -25_000, excluded: true }),
      ]),
    });
  });

  it("day 3: the holdings' value at the end of each month", async () => {
    expect(await api(NOW.day3, "/api/investment-history?months=2")).toEqual([
      // First read on day 1, so December, as of day 3, is the only month.
      {
        month: "2026-12",
        date: "2026-12-07",
        oldestDate: "2026-12-07",
        value: 420_000,
        cost: 400_000,
      },
    ]);
  });
});
