import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
let worker: { url: string; process: ChildProcess };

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

function run(command: string[], options: { env?: NodeJS.ProcessEnv } = {}) {
  const child = spawn(process.execPath, command, {
    cwd: CRAWLER,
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
// reaches the crawler or wrangler.
const BASE_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
  WRANGLER_SEND_METRICS: "false",
};

const wrangler = (args: string[]) => run([WRANGLER, ...args], { env: BASE_ENV });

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
    if (ready) return { url, process: dev.child };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  dev.child.kill();
  throw new Error(`wrangler dev did not start:\n${dev.output()}`);
}

async function crawl(now: string) {
  const { exited } = run(
    ["--import", "./test/e2e/clock.ts", "src/run.ts", "--source", "moneyforward", "--months", "4"],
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

function eventsSince(start: number) {
  return twin.events.slice(start);
}

const bank = { externalId: "mf-bank-1", name: "ツイン銀行", institution: "ツイン銀行" };
const cardA = { externalId: "mf-card-a", name: "ツインカードA", institution: "ツインカードA" };
const cardB = { externalId: "mf-card-b", name: "ツインカードB", institution: "ツインカードB" };

describe("the crawler against the fake MoneyForward", () => {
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
      { card: cardA, bank: { externalId: "mf-bank-1", source: "derived" }, billing: null },
      { card: cardB, bank: { externalId: "mf-bank-1", source: "derived" }, billing: null },
    ]);
  });

  it("day 1: the forecast holds the estimated, scraped and loan withdrawals", async () => {
    const billing = { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 };
    await api(NOW.day1, "/api/card-settlements/mf-card-a", {
      bankExternalId: "mf-bank-1",
      billing,
    });

    // 500,000 on 12-03, then:
    // 12-10 カードA, 10/16-11/15: -3,000 -7,000 (the -9,999 is 計算対象外)
    // 12-28 カードB as scraped, for November (the month before)
    // 12-31 オートローン, due on 末日
    //  1-11 カードA, 11/16-12/15: -5,000 +1,000 -2,000 (the +500 is 計算対象外),
    //       due 1/10, a Sunday; still open on 12-03
    // The loan's 1/31 is a Sunday, so it moves to 2/1, after the window.
    const events = [
      {
        kind: "card_withdrawal",
        card: cardA,
        statementMonth: "2026-11",
        basis: {
          kind: "estimated",
          periodStart: "2026-10-16",
          periodEnd: "2026-11-15",
          open: false,
        },
        date: "2026-12-10",
        accountExternalId: "mf-bank-1",
        amount: -10_000,
        description: "ツインカードA",
        balanceAfter: 490_000,
      },
      {
        kind: "card_withdrawal",
        card: cardB,
        statementMonth: "2026-11",
        basis: { kind: "confirmed" },
        date: "2026-12-28",
        accountExternalId: "mf-bank-1",
        amount: -25_000,
        description: "ツインカードB",
        balanceAfter: 465_000,
      },
      {
        kind: "loan_repayment",
        categoryMinor: "自動車ローン",
        lastPaymentDate: "2026-11-30",
        date: "2026-12-31",
        accountExternalId: "mf-bank-1",
        amount: -35_000,
        description: "オートローン",
        balanceAfter: 430_000,
      },
      {
        kind: "card_withdrawal",
        card: cardA,
        statementMonth: "2026-12",
        basis: {
          kind: "estimated",
          periodStart: "2026-11-16",
          periodEnd: "2026-12-15",
          open: true,
        },
        date: "2027-01-11",
        accountExternalId: "mf-bank-1",
        amount: -6_000,
        description: "ツインカードA",
        balanceAfter: 424_000,
      },
    ];
    const scope = {
      effectiveFrom: "2026-12-03",
      startBalance: 500_000,
      endBalance: 424_000,
      minBalance: 424_000,
      minDate: "2027-01-11",
      floor: 0,
      floorBreachDate: null,
      events,
    };
    expect(await api(NOW.day1, "/api/cash-forecast")).toEqual({
      from: "2026-12-03",
      to: "2027-01-31",
      total: scope,
      banks: [{ account: bank, balanceDate: "2026-12-03", ...scope }],
      unmappedCards: [],
      suggestions: [],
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

  it("day 3: an expired ME session signs in again through the live ID session", async () => {
    twin.setScenario(day3);
    twin.expireMeSessions();
    const start = twin.events.length;
    await crawl(NOW.day3);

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
});
