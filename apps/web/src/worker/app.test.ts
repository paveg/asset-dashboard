import { env } from "cloudflare:workers";
import { resetDatabase } from "@asset-dashboard/db/test/reset-database";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { describe, expect, it, vi } from "vitest";
import {
  yearMonthSchema,
  type MonthlySummary,
  type TransactionList,
  type TransactionRow,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import { eventHref, type CashForecast } from "../client/cash-scope.ts";
import { breakdown, categoryHref } from "../client/category-breakdown.ts";
import {
  filterRows,
  monthHref,
  NO_FILTERS,
  parseView,
  totalsOf,
  transactionsApiPath,
} from "../client/transaction-view.ts";
import { createApp, type Bindings } from "./app.ts";

const issuer = "https://team.cloudflareaccess.com";
const audience = "asset-dashboard-aud";
const ingestClientId = "ingest.access";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const { privateKey: strangerKey } = await generateKeyPair("RS256");
const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1" }] });
// 2026-12-10 00:30 in JST.
const app = createApp(
  () => jwks,
  () => new Date("2026-12-09T15:30:00Z"),
);

const bindings: Bindings = {
  DB: env.DB,
  ASSETS: env.ASSETS,
  ACCESS_TEAM_DOMAIN: issuer,
  ACCESS_AUD: audience,
  INGEST_SERVICE_TOKEN_CLIENT_ID: ingestClientId,
};

const userClaims = { email: "me@example.com" };
const ingestClaims = { common_name: ingestClientId };

function sign(
  claims: JWTPayload,
  options: { issuer?: string; audience?: string; expiresAt?: number; key?: CryptoKey } = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(options.issuer ?? issuer)
    .setAudience(options.audience ?? audience)
    .setIssuedAt()
    .setExpirationTime(options.expiresAt ?? "5m")
    .sign(options.key ?? privateKey);
}

async function send(
  path: string,
  init: { token?: string; method?: string; body?: unknown; headers?: Record<string, string> } = {},
  bindingsForRequest: Bindings = bindings,
) {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("Cf-Access-Jwt-Assertion", init.token);
  return app.request(
    new URL(path, "https://asset-dashboard.example.workers.dev"),
    {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    },
    bindingsForRequest,
  );
}

const scrapeResult = {
  fetchedAt: "2026-12-01T00:00:00Z",
  accounts: [{ externalId: "bank", name: "Main", institution: "Test Bank", type: "bank" }],
  transactions: [
    {
      externalId: "salary",
      accountExternalId: "bank",
      date: "2026-11-25",
      amount: 300_000,
      categoryMajor: "収入",
      categoryMinor: "給与",
      description: "salary",
      isTransfer: false,
      counterpartAccountExternalId: null,
    },
  ],
  snapshots: [],
  holdings: [],
  holdingSnapshots: [],
  cardWithdrawals: [],
  assetHistory: [],
  liabilities: null,
};

describe("reads", () => {
  it("serves the monthly summary to a user", async () => {
    const response = await send("/api/summary?month=2026-11", { token: await sign(userClaims) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ month: "2026-11" });
  });

  it("serves every month of a cashflow range to a user", async () => {
    const response = await send("/api/cashflow?from=2026-10&to=2026-11", {
      token: await sign(userClaims),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { month: "2026-10", income: 0, expense: 0, net: 0 },
      { month: "2026-11", income: 0, expense: 0, net: 0 },
    ]);
  });

  it.each([
    ["no range", ""],
    ["a malformed month", "?from=2026-1&to=2026-11"],
    ["to before from", "?from=2026-11&to=2026-10"],
    ["more than 120 months", "?from=2016-11&to=2026-11"],
  ])("rejects a cashflow request with %s with 400", async (_, query) => {
    const response = await send(`/api/cashflow${query}`, { token: await sign(userClaims) });
    expect(response.status).toBe(400);
  });

  it("serves 120 months of cashflow", async () => {
    const response = await send("/api/cashflow?from=2016-12&to=2026-11", {
      token: await sign(userClaims),
    });
    expect(await response.json()).toHaveLength(120);
  });

  it.each([
    ["0000-01", "0000-02", 2],
    ["0050-01", "0051-01", 13],
    ["0099-12", "0100-01", 2],
    ["9990-01", "9990-03", 3],
    ["9990-01", "9999-12", 120],
    ["9999-12", "9999-12", 1],
  ])("serves every month from %s to %s, at either end of the calendar", async (from, to, n) => {
    const response = await send(`/api/cashflow?from=${from}&to=${to}`, {
      token: await sign(userClaims),
    });
    expect(response.status).toBe(200);
    const months: { month: string }[] = await response.json();
    expect(months.map((point) => point.month)).toEqual(
      Array.from({ length: n }, (_, i) => {
        const index = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7)) - 1 + i;
        return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
      }),
    );
  });

  it("rejects 121 months that end at the calendar's last month with 400", async () => {
    const response = await send("/api/cashflow?from=9989-12&to=9999-12", {
      token: await sign(userClaims),
    });
    expect(response.status).toBe(400);
  });

  it("serves the SPA to a user", async () => {
    const response = await send("/", { token: await sign(userClaims) });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<div id="root">');
  });

  it("rejects a malformed month with 400", async () => {
    const response = await send("/api/summary?month=bad", { token: await sign(userClaims) });
    expect(response.status).toBe(400);
  });

  it("forbids a service token from reading", async () => {
    const response = await send("/api/assets", { token: await sign(ingestClaims) });
    expect(response.status).toBe(403);
  });
});

describe("ingest", () => {
  it("saves a scrape result sent with the ingest service token", async () => {
    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(ingestClaims),
      body: scrapeResult,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accounts: 1,
      transactions: 1,
      snapshots: 0,
      holdings: 0,
      holdingSnapshots: 0,
      cardWithdrawals: 0,
      assetHistory: 0,
      liabilities: 0,
      deletionSkipped: [],
    });

    const summary = await send("/api/summary?month=2026-11", { token: await sign(userClaims) });
    expect(await summary.json()).toMatchObject({ income: 300_000 });
  });

  it("requires a signed-in user to read cash flow freshness", async () => {
    const path = "/api/assets/freshness";
    expect((await send(path)).status).toBe(401);
    expect((await send(path, { token: await sign(ingestClaims) })).status).toBe(403);
  });

  it("distinguishes a failed freshness query from an empty read history", async () => {
    const prepare = vi.spyOn(bindings.DB, "prepare").mockImplementationOnce(() => {
      throw new Error("read failed");
    });
    try {
      expect((await asUser("/api/assets/freshness")).status).toBe(500);
    } finally {
      prepare.mockRestore();
    }
  });

  it("records the latest cash flow read even with no transactions", async () => {
    expect(await readFreshness()).toEqual({ fetchedAt: null });
    await ingest({
      ...scrapeResult,
      transactions: [],
      cashFlowCoverage: {
        accountExternalIds: ["bank"],
        periods: [{ start: "2026-11-01", end: "2026-11-30" }],
      },
    });
    expect(await readFreshness()).toEqual({ fetchedAt: "2026-12-01T00:00:00.000Z" });
  });

  it("reports and logs a month whose page lists none of its stored rows, and keeps them", async () => {
    const november = { start: "2026-11-01", end: "2026-11-30" };
    const cashFlowCoverage = { accountExternalIds: ["bank"], periods: [november] };
    await ingest({ ...scrapeResult, cashFlowCoverage });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(ingestClaims),
      body: { ...scrapeResult, transactions: [], cashFlowCoverage },
    });
    const counts = { ...november, stored: 1, missing: 1, listed: 0 };
    expect(await response.json()).toMatchObject({ deletionSkipped: [counts] });
    expect(warn.mock.calls).toEqual([[JSON.stringify({ event: "deletion-skipped", ...counts })]]);
    warn.mockRestore();
    const summary = await send("/api/summary?month=2026-11", { token: await sign(userClaims) });
    expect(await summary.json()).toMatchObject({ income: 300_000 });
  });

  it.each([
    ["a user", userClaims],
    ["another service token", { common_name: "other.access" }],
  ])("forbids %s with 403", async (_, claims) => {
    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(claims),
      body: scrapeResult,
    });
    expect(response.status).toBe(403);
  });

  it("rejects an invalid scrape result with 400", async () => {
    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(ingestClaims),
      body: { ...scrapeResult, accounts: [] },
    });
    expect(response.status).toBe(400);
  });

  it.each([
    ["2026-12-01T00:00:00+09", 400],
    ["2026-02-31T00:00:00Z", 400],
    ["2026-12-01T00:00:00+0900", 200],
    ["2026-12-01 00:00:00Z", 200],
    ["2026-12-01T00:00:00.123456789Z", 200],
  ])("answers a fetchedAt of %s with %i", async (fetchedAt, status) => {
    const response = await send("/api/ingest", {
      method: "POST",
      token: await sign(ingestClaims),
      body: { ...scrapeResult, fetchedAt },
    });
    expect(response.status).toBe(status);
  });
});

describe("authentication", () => {
  it.each([
    ["no JWT", async () => undefined],
    ["a JWT for another audience", () => sign(userClaims, { audience: "other" })],
    [
      "a JWT from another issuer",
      () => sign(userClaims, { issuer: "https://evil.cloudflareaccess.com" }),
    ],
    ["an expired JWT", () => sign(userClaims, { expiresAt: Math.floor(Date.now() / 1000) - 60 })],
    ["a JWT signed by an unknown key", () => sign(userClaims, { key: strangerKey })],
  ])("rejects %s with 401 on every route", async (_, token) => {
    for (const path of ["/", "/api/summary?month=2026-11", "/api/assets"]) {
      expect((await send(path, { token: await token() })).status).toBe(401);
    }
  });
});

describe("local dev bypass", () => {
  const bypass: Bindings = { ...bindings, ACCESS_DEV_BYPASS: "true" };

  it("injects a user on localhost and the ingest service on request", async () => {
    expect((await send("http://localhost:8787/api/assets", {}, bypass)).status).toBe(200);
    const ingestResponse = await send(
      "http://localhost:8787/api/ingest",
      { method: "POST", body: scrapeResult, headers: { "X-Dev-Identity": "service" } },
      bypass,
    );
    expect(ingestResponse.status).toBe(200);
  });

  it("does not apply to other hosts", async () => {
    expect((await send("/api/assets", {}, bypass)).status).toBe(401);
  });
});

async function asUser(path: string, init: { method?: string; body?: unknown } = {}) {
  return send(path, { ...init, token: await sign(userClaims) });
}

async function ingest(body: unknown) {
  const response = await send("/api/ingest", {
    method: "POST",
    token: await sign(ingestClaims),
    body,
  });
  expect(response.status).toBe(200);
}

const account = (externalId: string, name: string, institution: string, type: string) => ({
  externalId,
  name,
  institution,
  type,
});

const householdScrape = {
  fetchedAt: "2026-12-01T00:00:00Z",
  accounts: [
    account("bank-a", "普通預金", "A銀行", "bank"),
    account("bank-b", "普通預金", "B銀行", "bank"),
    account("card-main", "メインカード", "Aカード", "card"),
    account("card-sub", "サブカード", "Bカード", "card"),
    account("nisa", "NISA", "C証券", "securities"),
  ],
  transactions: [],
  snapshots: [
    { accountExternalId: "bank-a", date: "2026-10-31", category: "預金・現金", amount: 520_000 },
    { accountExternalId: "bank-b", date: "2026-10-31", category: "預金・現金", amount: 600_000 },
    { accountExternalId: "nisa", date: "2026-10-31", category: "投資信託", amount: 900_000 },
    { accountExternalId: "bank-a", date: "2026-11-30", category: "預金・現金", amount: 488_600 },
    { accountExternalId: "bank-b", date: "2026-11-30", category: "預金・現金", amount: 631_400 },
    { accountExternalId: "nisa", date: "2026-11-30", category: "投資信託", amount: 1_000_000 },
  ],
  holdings: [
    { externalId: "world", accountExternalId: "nisa", name: "全世界株式", kind: "投資信託" },
    { externalId: "us", accountExternalId: "nisa", name: "米国株式", kind: "投資信託" },
  ],
  holdingSnapshots: [
    {
      holdingExternalId: "world",
      date: "2026-10-31",
      value: 540_000,
      cost: 500_000,
      dailyChange: null,
    },
    {
      holdingExternalId: "us",
      date: "2026-10-31",
      value: 360_000,
      cost: 300_000,
      dailyChange: null,
    },
    {
      holdingExternalId: "world",
      date: "2026-11-30",
      value: 600_000,
      cost: 520_000,
      dailyChange: 4_000,
    },
    {
      holdingExternalId: "us",
      date: "2026-11-30",
      value: 400_000,
      cost: 320_000,
      dailyChange: -1_000,
    },
  ],
  cardWithdrawals: [
    {
      cardAccountExternalId: "card-main",
      statementMonth: "2026-11",
      date: "2026-12-10",
      amount: 440_400,
      confirmed: true,
    },
    {
      cardAccountExternalId: "card-sub",
      statementMonth: "2026-11",
      date: "2026-12-27",
      amount: 38_500,
      confirmed: false,
    },
  ],
  assetHistory: [
    { date: "2013-11-30", category: "預金・現金", amount: 300_000 },
    { date: "2026-10-31", category: "預金・現金", amount: 1_120_000 },
    { date: "2026-10-31", category: "投資信託", amount: 900_000 },
    { date: "2026-11-30", category: "預金・現金", amount: 1_120_000 },
    { date: "2026-11-30", category: "投資信託", amount: 1_000_000 },
  ],
  liabilities: {
    date: "2026-12-01",
    items: [
      {
        category: "クレジットカード利用残高",
        name: "ご利用残高",
        institution: "Main Card",
        amount: 52_000,
      },
      { category: "その他", name: "ローン", institution: "Bank A", amount: 1_500_000 },
    ],
  },
};

describe("cash forecast", () => {
  it("finds the bank that drops below its floor and the bank that can cover it", async () => {
    await ingest(householdScrape);
    for (const [path, method, body] of [
      ["/api/card-settlements/card-main", "PUT", { bankExternalId: "bank-a" }],
      [
        "/api/recurring-flows",
        "POST",
        { accountExternalId: "bank-a", dayOfMonth: 25, amount: 320_000, description: "給与" },
      ],
      ["/api/balance-floors", "PUT", { scope: "total", floor: 300_000 }],
      [
        "/api/balance-floors",
        "PUT",
        { scope: "account", accountExternalId: "bank-a", floor: 100_000 },
      ],
      [
        "/api/balance-floors",
        "PUT",
        { scope: "account", accountExternalId: "bank-b", floor: 100_000 },
      ],
    ] as const) {
      expect((await asUser(path, { method, body })).status).toBeLessThan(300);
    }

    const response = await asUser("/api/cash-forecast?from=2026-12-01&to=2026-12-31");

    expect(response.status).toBe(200);
    const forecast = await response.json<{
      banks: {
        account: { externalId: string };
        minBalance: number;
        minDate: string;
        floorBreachDate: string | null;
      }[];
      unmappedCards: { card: { externalId: string }; withdrawals: unknown[] }[];
      suggestions: {
        destination: { externalId: string };
        deadline: string;
        transfers: { source: { externalId: string }; amount: number }[];
        uncovered: number;
      }[];
    }>();
    expect(
      forecast.banks.map(({ account: bank, minBalance, minDate, floorBreachDate }) => ({
        bank: bank.externalId,
        minBalance,
        minDate,
        floorBreachDate,
      })),
    ).toEqual([
      { bank: "bank-a", minBalance: 48_200, minDate: "2026-12-10", floorBreachDate: "2026-12-10" },
      { bank: "bank-b", minBalance: 631_400, minDate: "2026-12-01", floorBreachDate: null },
    ]);
    expect(forecast.unmappedCards).toEqual([
      {
        card: { externalId: "card-sub", name: "サブカード", institution: "Bカード" },
        withdrawals: [
          {
            statementMonth: "2026-11",
            date: "2026-12-27",
            amount: 38_500,
            basis: { kind: "unconfirmed" },
          },
        ],
      },
    ]);
    expect(
      forecast.suggestions.map(({ destination, deadline, transfers, uncovered }) => ({
        to: destination.externalId,
        deadline,
        transfers: transfers.map(({ source, amount }) => ({ from: source.externalId, amount })),
        uncovered,
      })),
    ).toEqual([
      {
        to: "bank-a",
        deadline: "2026-12-09",
        transfers: [{ from: "bank-b", amount: 51_800 }],
        uncovered: 0,
      },
    ]);
  });

  it("counts a statement once after its withdrawal date moves past the old date", async () => {
    const scrape = {
      ...householdScrape,
      accounts: householdScrape.accounts.slice(0, 3),
      snapshots: [
        {
          accountExternalId: "bank-a",
          date: "2026-11-30",
          category: "預金・現金",
          amount: 488_600,
        },
      ],
      holdings: [],
      holdingSnapshots: [],
    };
    const statement = {
      cardAccountExternalId: "card-main",
      statementMonth: "2026-11",
      amount: 100_000,
    };
    // 12-27 is a Sunday, so the bank takes the withdrawal on Monday the 28th.
    await ingest({
      ...scrape,
      fetchedAt: "2026-12-27T00:00:00Z",
      cardWithdrawals: [{ ...statement, date: "2026-12-27", confirmed: false }],
    });
    await ingest({
      ...scrape,
      fetchedAt: "2026-12-28T00:00:00Z",
      cardWithdrawals: [{ ...statement, date: "2026-12-28", confirmed: true }],
    });
    await asUser("/api/card-settlements/card-main", {
      method: "PUT",
      body: { bankExternalId: "bank-a" },
    });

    const response = await asUser("/api/cash-forecast?from=2026-12-01&to=2026-12-31");

    const forecast = await response.json<{
      banks: { endBalance: number; events: { kind: string; date: string; amount: number }[] }[];
    }>();
    expect(
      forecast.banks[0]?.events.map(({ kind, date, amount }) => ({ kind, date, amount })),
    ).toEqual([{ kind: "card_withdrawal", date: "2026-12-28", amount: -100_000 }]);
    expect(forecast.banks[0]?.endBalance).toBe(388_600);
  });

  it("charges today's forecast with a withdrawal dated after the last snapshot", async () => {
    // The last scrape was on 12-08. Today is 12-10, and the card took 440,400 on 12-09.
    await ingest({
      ...householdScrape,
      fetchedAt: "2026-12-08T00:00:00Z",
      snapshots: [
        {
          accountExternalId: "bank-a",
          date: "2026-12-08",
          category: "預金・現金",
          amount: 488_600,
        },
        {
          accountExternalId: "bank-b",
          date: "2026-12-08",
          category: "預金・現金",
          amount: 631_400,
        },
      ],
      cardWithdrawals: [
        {
          cardAccountExternalId: "card-main",
          statementMonth: "2026-11",
          date: "2026-12-09",
          amount: 440_400,
          confirmed: true,
        },
      ],
    });
    for (const [path, body] of [
      ["/api/card-settlements/card-main", { bankExternalId: "bank-a" }],
      ["/api/balance-floors", { scope: "account", accountExternalId: "bank-a", floor: 100_000 }],
      ["/api/balance-floors", { scope: "account", accountExternalId: "bank-b", floor: 100_000 }],
    ] as const) {
      expect((await asUser(path, { method: "PUT", body })).status).toBe(200);
    }

    const forecast = await (
      await asUser("/api/cash-forecast")
    ).json<{
      banks: {
        balanceDate: string;
        effectiveFrom: string;
        startBalance: number;
        floorBreachDate: string | null;
      }[];
      suggestions: unknown[];
    }>();

    expect(forecast.banks[0]).toMatchObject({
      balanceDate: "2026-12-08",
      effectiveFrom: "2026-12-10",
      startBalance: 48_200,
      floorBreachDate: "2026-12-10",
    });
    expect(forecast.suggestions).toHaveLength(1);
  });

  it("defaults to today in JST through the end of next month", async () => {
    const response = await asUser("/api/cash-forecast");

    expect(await response.json()).toMatchObject({ from: "2026-12-10", to: "2027-01-31" });
  });

  it.each([
    ["a malformed date", "?from=2026-13-01"],
    ["to before from", "?from=2026-12-31&to=2026-12-01"],
    ["a range over a year", "?from=2026-01-01&to=2027-12-31"],
  ])("rejects %s with 400", async (_, query) => {
    expect((await asUser(`/api/cash-forecast${query}`)).status).toBe(400);
  });
});

describe("forecast config", () => {
  it("maps a card to its settlement bank and remaps it on a second PUT", async () => {
    await ingest(householdScrape);

    const first = await asUser("/api/card-settlements/card-sub", {
      method: "PUT",
      body: { bankExternalId: "bank-a" },
    });
    await asUser("/api/card-settlements/card-sub", {
      method: "PUT",
      body: { bankExternalId: "bank-b" },
    });

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      cardExternalId: "card-sub",
      bankExternalId: "bank-a",
      billing: null,
    });
    const forecast = await (
      await asUser("/api/cash-forecast?from=2026-12-01&to=2026-12-31")
    ).json<{
      banks: { events: { accountExternalId: string; kind: string }[] }[];
    }>();
    expect(forecast.banks.flatMap((bank) => bank.events)).toMatchObject([
      { accountExternalId: "bank-b", kind: "card_withdrawal" },
    ]);
  });

  it("lists every card with its billing rule and clears the rule on a PUT without one", async () => {
    await ingest(householdScrape);
    const billing = { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 2 };

    const saved = await asUser("/api/card-settlements/card-main", {
      method: "PUT",
      body: { bankExternalId: "bank-b", billing },
    });
    const listed = await (await asUser("/api/card-settlements")).json();
    await asUser("/api/card-settlements/card-main", {
      method: "PUT",
      body: { bankExternalId: "bank-b" },
    });
    const cleared = await (await asUser("/api/card-settlements")).json();

    expect(saved.status).toBe(200);
    expect(listed).toEqual([
      {
        card: { externalId: "card-main", name: "メインカード", institution: "Aカード" },
        bank: { externalId: "bank-b", source: "configured" },
        billing: { source: "configured", rule: billing },
      },
      {
        card: { externalId: "card-sub", name: "サブカード", institution: "Bカード" },
        bank: null,
        billing: { source: "none", reason: "unused" },
      },
    ]);
    expect(cleared).toMatchObject([
      {
        bank: { externalId: "bank-b", source: "configured" },
        billing: { source: "none", reason: "unused" },
      },
      {},
    ]);
  });

  it("suggests the bank that last paid a card and charges it until a bank is saved", async () => {
    await ingest({
      ...householdScrape,
      transactions: [
        {
          externalId: "sub-payment",
          accountExternalId: "bank-b",
          date: "2026-11-27",
          amount: -30_000,
          categoryMajor: "振替",
          categoryMinor: null,
          description: "口座振替 サブカード",
          isTransfer: true,
          counterpartAccountExternalId: "card-sub",
        },
      ],
    });
    const forecast = async () =>
      (await asUser("/api/cash-forecast?from=2026-12-01&to=2026-12-31")).json<{
        banks: { account: { externalId: string }; events: { kind: string }[] }[];
        unmappedCards: { card: { externalId: string } }[];
      }>();
    const subCard = async () =>
      (await (await asUser("/api/card-settlements")).json<{ bank: unknown }[]>())[1];

    const suggested = await subCard();
    const derivedForecast = await forecast();
    await asUser("/api/card-settlements/card-sub", {
      method: "PUT",
      body: { bankExternalId: "bank-b" },
    });

    expect(suggested).toMatchObject({ bank: { externalId: "bank-b", source: "derived" } });
    expect(derivedForecast.unmappedCards.map((row) => row.card.externalId)).toEqual(["card-main"]);
    expect(
      derivedForecast.banks.find((bank) => bank.account.externalId === "bank-b")?.events,
    ).toMatchObject([{ kind: "card_withdrawal" }]);
    expect(await subCard()).toMatchObject({ bank: { externalId: "bank-b", source: "configured" } });
  });

  it("estimates the withdrawal of a card with a billing rule from its spending", async () => {
    await ingest({
      ...householdScrape,
      transactions: [
        {
          externalId: "lunch",
          accountExternalId: "card-sub",
          date: "2026-11-20",
          amount: -24_000,
          categoryMajor: "食費",
          categoryMinor: null,
          description: "lunch",
          isTransfer: false,
          counterpartAccountExternalId: null,
        },
      ],
      cardWithdrawals: [],
    });
    await asUser("/api/card-settlements/card-sub", {
      method: "PUT",
      body: {
        bankExternalId: "bank-b",
        billing: { closingDay: 31, withdrawalDay: 26, withdrawalMonthOffset: 1 },
      },
    });

    const forecast = await (
      await asUser("/api/cash-forecast?from=2026-12-01&to=2026-12-31")
    ).json<{ banks: { events: unknown[] }[]; unmappedCards: unknown[] }>();

    expect(forecast.unmappedCards).toEqual([]);
    expect(forecast.banks[1]?.events).toMatchObject([
      {
        kind: "card_withdrawal",
        date: "2026-12-28",
        amount: -24_000,
        basis: {
          kind: "estimated",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          open: false,
        },
      },
    ]);
  });

  it("serves the banks a card can settle to", async () => {
    await ingest(householdScrape);

    const banks = await (await asUser("/api/banks")).json();

    expect(banks).toEqual([
      { externalId: "bank-a", name: "普通預金", institution: "A銀行" },
      { externalId: "bank-b", name: "普通預金", institution: "B銀行" },
    ]);
  });

  it.each([
    ["a closing day of 0", { closingDay: 0, withdrawalDay: 10, withdrawalMonthOffset: 1 }],
    ["a withdrawal day of 32", { closingDay: 15, withdrawalDay: 32, withdrawalMonthOffset: 1 }],
    ["a month offset of 3", { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 3 }],
    ["a rule without a withdrawal day", { closingDay: 15, withdrawalMonthOffset: 1 }],
  ])("rejects a billing rule with %s", async (_, billing) => {
    await ingest(householdScrape);

    const response = await asUser("/api/card-settlements/card-main", {
      method: "PUT",
      body: { bankExternalId: "bank-a", billing },
    });

    expect(response.status).toBe(400);
  });

  it.each([
    ["an unknown card", "/api/card-settlements/missing", { bankExternalId: "bank-a" }, 404],
    [
      "a bank in place of the card",
      "/api/card-settlements/bank-a",
      { bankExternalId: "bank-b" },
      404,
    ],
    [
      "a card in place of the bank",
      "/api/card-settlements/card-main",
      { bankExternalId: "card-sub" },
      400,
    ],
    ["a body without a bank", "/api/card-settlements/card-main", {}, 400],
  ])("rejects %s", async (_, path, body, status) => {
    await ingest(householdScrape);

    expect((await asUser(path, { method: "PUT", body })).status).toBe(status);
  });

  it("creates, lists, replaces, and deletes a recurring flow", async () => {
    await ingest(householdScrape);
    const salary = {
      accountExternalId: "bank-a",
      dayOfMonth: 25,
      amount: 320_000,
      description: "給与",
    };

    const created = await asUser("/api/recurring-flows", { method: "POST", body: salary });
    const { id } = await created.json<{ id: number }>();
    const replaced = await asUser(`/api/recurring-flows/${id}`, {
      method: "PUT",
      body: { ...salary, amount: 330_000, active: false },
    });
    const listed = await (await asUser("/api/recurring-flows")).json();
    const deleted = await asUser(`/api/recurring-flows/${id}`, { method: "DELETE" });

    expect(created.status).toBe(201);
    expect(replaced.status).toBe(200);
    expect(listed).toEqual([{ ...salary, id, amount: 330_000, active: false }]);
    expect(deleted.status).toBe(204);
    expect(await (await asUser("/api/recurring-flows")).json()).toEqual([]);
  });

  it.each([
    ["day 32", { dayOfMonth: 32 }],
    ["a fractional day", { dayOfMonth: 1.5 }],
    ["a zero amount", { amount: 0 }],
    ["a card account", { accountExternalId: "card-main" }],
    ["an unknown account", { accountExternalId: "missing" }],
  ])("rejects a recurring flow on %s with 400", async (_, override) => {
    await ingest(householdScrape);
    const body = {
      accountExternalId: "bank-a",
      dayOfMonth: 25,
      amount: 320_000,
      description: "給与",
      ...override,
    };

    expect((await asUser("/api/recurring-flows", { method: "POST", body })).status).toBe(400);
  });

  it.each([
    ["PUT", "/api/recurring-flows/999"],
    ["PUT", "/api/recurring-flows/abc"],
    ["DELETE", "/api/recurring-flows/999"],
    ["DELETE", "/api/manual-flows/999"],
  ])("answers %s %s with 404", async (method, path) => {
    await ingest(householdScrape);
    const body = {
      accountExternalId: "bank-a",
      dayOfMonth: 25,
      amount: 320_000,
      description: "給与",
    };

    expect((await asUser(path, { method, body })).status).toBe(404);
  });

  it("creates, lists, and deletes a manual flow", async () => {
    await ingest(householdScrape);
    const trip = {
      accountExternalId: "bank-b",
      date: "2026-12-18",
      amount: -42_000,
      description: "帰省",
    };

    const created = await asUser("/api/manual-flows", { method: "POST", body: trip });
    const { id } = await created.json<{ id: number }>();
    const listed = await (await asUser("/api/manual-flows")).json();
    const deleted = await asUser(`/api/manual-flows/${id}`, { method: "DELETE" });

    expect(created.status).toBe(201);
    expect(listed).toEqual([{ ...trip, id }]);
    expect(deleted.status).toBe(204);
    expect(await (await asUser("/api/manual-flows")).json()).toEqual([]);
  });

  it("loads a zero reserve by default and after clearing a saved reserve", async () => {
    await ingest(householdScrape);

    expect(await loadTotalFloor()).toBe(0);
    for (const floor of [120000, 0]) {
      expect(
        (await asUser("/api/balance-floors", { method: "PUT", body: { scope: "total", floor } }))
          .status,
      ).toBe(200);
      expect(await loadTotalFloor()).toBe(floor);
    }
  });

  it("keeps the latest floor of the total and of each bank", async () => {
    await ingest(householdScrape);
    for (const body of [
      { scope: "total", floor: 100_000 },
      { scope: "account", accountExternalId: "bank-a", floor: 50_000 },
      { scope: "total", floor: 200_000 },
      { scope: "account", accountExternalId: "bank-a", floor: 70_000 },
    ]) {
      expect((await asUser("/api/balance-floors", { method: "PUT", body })).status).toBe(200);
    }

    const forecast = await (
      await asUser("/api/cash-forecast")
    ).json<{
      total: { floor: number };
      banks: { floor: number }[];
    }>();
    expect(forecast.total.floor).toBe(200_000);
    expect(forecast.banks.map((bank) => bank.floor)).toEqual([70_000, 0]);
  });

  it.each([
    ["a card account", { scope: "account", accountExternalId: "card-main", floor: 1 }],
    ["an account scope without an account", { scope: "account", floor: 1 }],
    ["a negative total", { scope: "total", floor: -1 }],
    ["an unknown scope", { scope: "bank", floor: 1 }],
  ])("rejects a floor on %s with 400", async (_, body) => {
    await ingest(householdScrape);

    expect((await asUser("/api/balance-floors", { method: "PUT", body })).status).toBe(400);
  });
});

describe("investments and history", () => {
  it("serves the latest holdings with totals", async () => {
    await ingest(householdScrape);

    const response = await asUser("/api/holdings");

    expect(await response.json()).toMatchObject({
      date: "2026-11-30",
      total: { value: 1_000_000, cost: 840_000, gain: 160_000, dailyChange: 3_000 },
      holdings: [
        { externalId: "world", value: 600_000, gain: 80_000, weight: 0.6 },
        { externalId: "us", value: 400_000, gain: 80_000, weight: 0.4 },
      ],
    });
  });

  it("serves the month-end investment and net worth series", async () => {
    await ingest(householdScrape);

    const investments = await asUser("/api/investment-history?months=12");
    const netWorth = await asUser("/api/net-worth-history");

    expect(await investments.json()).toEqual([
      {
        month: "2026-10",
        date: "2026-10-31",
        oldestDate: "2026-10-31",
        value: 900_000,
        cost: 800_000,
      },
      {
        month: "2026-11",
        date: "2026-11-30",
        oldestDate: "2026-11-30",
        value: 1_000_000,
        cost: 840_000,
      },
    ]);
    expect(await netWorth.json()).toEqual([
      {
        month: "2013-11",
        date: "2013-11-30",
        total: 300_000,
        byCategory: [{ category: "預金・現金", amount: 300_000 }],
      },
      {
        month: "2026-10",
        date: "2026-10-31",
        total: 2_020_000,
        byCategory: [
          { category: "預金・現金", amount: 1_120_000 },
          { category: "投資信託", amount: 900_000 },
        ],
      },
      {
        month: "2026-11",
        date: "2026-11-30",
        total: 2_120_000,
        byCategory: [
          { category: "預金・現金", amount: 1_120_000 },
          { category: "投資信託", amount: 1_000_000 },
        ],
      },
    ]);
  });

  it("serves only the latest months of the net worth history when asked", async () => {
    await ingest(householdScrape);

    expect(await (await asUser("/api/net-worth-history?months=1")).json()).toEqual([
      {
        month: "2026-11",
        date: "2026-11-30",
        total: 2_120_000,
        byCategory: [
          { category: "預金・現金", amount: 1_120_000 },
          { category: "投資信託", amount: 1_000_000 },
        ],
      },
    ]);
  });

  it("nets the latest assets against the latest liabilities", async () => {
    await ingest(householdScrape);

    expect(await (await asUser("/api/balance-sheet")).json()).toEqual({
      assets: {
        date: "2026-11-30",
        total: 2_120_000,
        byCategory: [
          { category: "預金・現金", amount: 1_120_000 },
          { category: "投資信託", amount: 1_000_000 },
        ],
      },
      liabilities: {
        date: "2026-12-01",
        total: 1_552_000,
        byCategory: [
          {
            category: "その他",
            total: 1_500_000,
            items: [{ name: "ローン", institution: "Bank A", amount: 1_500_000 }],
          },
          {
            category: "クレジットカード利用残高",
            total: 52_000,
            items: [{ name: "ご利用残高", institution: "Main Card", amount: 52_000 }],
          },
        ],
      },
      netWorth: 568_000,
    });
  });

  it.each(["0", "121", "abc", "1.5"])("rejects investment months=%s with 400", async (months) => {
    expect((await asUser(`/api/investment-history?months=${months}`)).status).toBe(400);
  });

  it.each(["0", "1201", "abc", "1.5"])("rejects net worth months=%s with 400", async (months) => {
    expect((await asUser(`/api/net-worth-history?months=${months}`)).status).toBe(400);
  });
});

describe("authorization of forecast routes", () => {
  it.each([
    ["GET", "/api/cash-forecast"],
    ["GET", "/api/holdings"],
    ["GET", "/api/investment-history"],
    ["GET", "/api/net-worth-history"],
    ["GET", "/api/banks"],
    ["GET", "/api/card-settlements"],
    ["PUT", "/api/card-settlements/card-main"],
    ["GET", "/api/recurring-flows"],
    ["POST", "/api/recurring-flows"],
    ["PUT", "/api/recurring-flows/1"],
    ["DELETE", "/api/recurring-flows/1"],
    ["GET", "/api/manual-flows"],
    ["POST", "/api/manual-flows"],
    ["DELETE", "/api/manual-flows/1"],
    ["PUT", "/api/balance-floors"],
  ])("forbids the ingest service token from %s %s", async (method, path) => {
    const body = method === "GET" ? undefined : {};
    const response = await send(path, { method, token: await sign(ingestClaims), body });

    expect(response.status).toBe(403);
  });
});

// One MoneyForward state, stored twice: as the crawler stored it before it
// kept every account and the 計算対象外 rows (legacyScrape), and as it stores
// it now (copyScrape). Every figure must read the same from both.
const copyAccounts = {
  legacy: [
    account("bank-a", "普通預金", "A銀行", "bank"),
    account("bank-b", "普通預金B", "B銀行", "bank"),
    account("card-main", "メインカード", "Aカード", "card"),
    account("nisa", "NISA", "C証券", "securities"),
  ],
  added: [
    account("suica", "モバイルSuica", "モバイルSuica", "emoney"),
    account("points", "Tポイント", "Tポイント", "point"),
    account("wallet", "財布", "財布", "wallet"),
    // Registered under a bank's and a card's name. /cf rows naming those go
    // to the bank and the card, so these two have none and no coverage.
    account("bank-a-points", "普通預金", "A銀行ポイント", "point"),
    account("card-main-prepaid", "メインカード", "Aカードプリペイド", "emoney"),
  ],
};

type CopyRow = {
  externalId: string;
  accountExternalId: string;
  date: string;
  amount: number;
  categoryMajor: string;
  categoryMinor: string | null;
  description: string;
  isTransfer: boolean;
  counterpartAccountExternalId: string | null;
  excluded?: boolean;
};

const spending = (
  externalId: string,
  accountExternalId: string,
  date: string,
  amount: number,
  [categoryMajor, categoryMinor]: [string, string],
  description: string,
): CopyRow => ({
  externalId,
  accountExternalId,
  date,
  amount,
  categoryMajor,
  categoryMinor,
  description,
  isTransfer: false,
  counterpartAccountExternalId: null,
});

const transfer = (
  externalId: string,
  accountExternalId: string,
  date: string,
  amount: number,
  counterpartAccountExternalId: string | null,
  description: string,
): CopyRow => ({
  externalId,
  accountExternalId,
  date,
  amount,
  categoryMajor: "振替",
  categoryMinor: null,
  description,
  isTransfer: true,
  counterpartAccountExternalId,
});

const SALARY: [string, string] = ["収入", "給与"];
const MORTGAGE: [string, string] = ["住宅", "住宅ローン"];
const ELECTRICITY: [string, string] = ["水道・光熱費", "電気代"];
const FOOD: [string, string] = ["食費", "外食"];

// The rows both crawlers keep. A charge to モバイルSuica names an account the
// old crawler did not keep, so it stored the other side as unknown.
const keptRows = (suica: string | null, transfersExcluded: boolean): CopyRow[] => [
  ...["2026-09-25", "2026-10-23", "2026-11-25"].map((date, index) =>
    spending(`salary-${index}`, "bank-a", date, 300_000, SALARY, "給与"),
  ),
  ...["2026-09-28", "2026-10-27", "2026-11-27"].map((date, index) =>
    spending(`mortgage-${index}`, "bank-a", date, -50_000, MORTGAGE, "住宅ローン"),
  ),
  ...(
    [
      ["2026-09-15", -6_000],
      ["2026-10-15", -7_000],
      ["2026-11-16", -6_500],
    ] as const
  ).map(([date, amount], index) =>
    spending(`electricity-${index}`, "bank-a", date, amount, ELECTRICITY, "電気料金"),
  ),
  ...["2026-09-10", "2026-10-12", "2026-11-10"].map((date, index) => ({
    ...transfer(`move-${index}`, "bank-a", date, -20_000, "bank-b", "振替 B銀行"),
    excluded: transfersExcluded,
  })),
  // MoneyForward filed the charges through November as spending, and
  // December's as a transfer to モバイルSuica, which pays December's due
  // month of the series only while its other side is unknown.
  ...["2026-09-07", "2026-10-05", "2026-11-05"].map((date, index) =>
    spending(`charge-${index}`, "bank-a", date, -3_000, ["その他", "電子マネー"], "オートチャージ"),
  ),
  {
    ...transfer("charge-3", "bank-a", "2026-12-07", -3_000, suica, "オートチャージ"),
    excluded: transfersExcluded,
  },
  {
    ...transfer("pay-card", "bank-a", "2026-11-27", -30_000, "card-main", "口座振替 カード"),
    excluded: transfersExcluded,
  },
  spending("card-1", "card-main", "2026-11-05", -10_000, FOOD, "レストラン"),
  spending("card-2", "card-main", "2026-11-20", -4_000, ["日用品", "雑貨"], "雑貨店"),
  spending("card-3", "card-main", "2026-12-02", -2_000, ["交通費", "電車"], "電車"),
];

// Rows only the crawler that copies MoneyForward keeps: the 計算対象外 ones
// and those of the other account types.
const addedRows: CopyRow[] = [
  { ...spending("ex-salary", "bank-a", "2026-11-26", 100_000, SALARY, "給与"), excluded: true },
  {
    ...spending("ex-mortgage", "bank-a", "2026-11-28", -50_000, MORTGAGE, "住宅ローン"),
    excluded: true,
  },
  {
    ...spending("ex-electricity", "bank-a", "2026-12-01", -9_999, ELECTRICITY, "電気料金"),
    excluded: true,
  },
  { ...spending("ex-card", "card-main", "2026-11-10", -7_777, FOOD, "レストラン"), excluded: true },
  spending("suica-1", "suica", "2026-11-06", -800, ["食費", "コンビニ"], "コンビニ"),
  {
    ...transfer("suica-charged", "suica", "2026-11-05", 3_000, "bank-a", "チャージ"),
    excluded: true,
  },
  spending("points-1", "points", "2026-11-01", 100, ["収入", "ポイント"], "ポイント付与"),
  spending("wallet-1", "wallet", "2026-12-01", -300, FOOD, "屋台"),
];

const copyScrapeBase = {
  fetchedAt: "2026-12-09T00:00:00Z",
  snapshots: [
    { accountExternalId: "bank-a", date: "2026-12-09", category: "預金・現金", amount: 800_000 },
    { accountExternalId: "bank-b", date: "2026-12-09", category: "預金・現金", amount: 300_000 },
    { accountExternalId: "nisa", date: "2026-12-09", category: "投資信託", amount: 500_000 },
  ],
  holdings: [
    { externalId: "world", accountExternalId: "nisa", name: "全世界株式", kind: "投資信託" },
  ],
  holdingSnapshots: [
    {
      holdingExternalId: "world",
      date: "2026-12-09",
      value: 500_000,
      cost: 400_000,
      dailyChange: 1_000,
    },
  ],
  cardWithdrawals: [],
  assetHistory: [
    { date: "2026-11-30", category: "預金・現金", amount: 1_050_000 },
    { date: "2026-11-30", category: "投資信託", amount: 490_000 },
    { date: "2026-12-09", category: "預金・現金", amount: 1_100_000 },
    { date: "2026-12-09", category: "投資信託", amount: 500_000 },
  ],
  liabilities: {
    date: "2026-12-09",
    items: [
      {
        category: "クレジットカード利用残高",
        name: "ご利用残高",
        institution: "Aカード",
        amount: 16_000,
      },
    ],
  },
};

// The old crawler's result had no excluded flag and no coverage.
const legacyScrape = {
  ...copyScrapeBase,
  accounts: copyAccounts.legacy,
  transactions: keptRows(null, false).map(({ excluded: _excluded, ...row }) => row),
};

const copyScrape = {
  ...copyScrapeBase,
  accounts: [...copyAccounts.legacy, ...copyAccounts.added],
  transactions: [...keptRows("suica", true), ...addedRows],
  cashFlowCoverage: {
    accountExternalIds: [...copyAccounts.legacy, ...copyAccounts.added]
      .map((row) => row.externalId)
      .filter((externalId) => !["bank-a-points", "card-main-prepaid"].includes(externalId)),
    periods: [{ start: "2026-09-01", end: "2026-12-31" }],
  },
};

// An earlier run of the copy saw two rows MoneyForward has since deleted.
const copyScrapeWithDeletedRows = {
  ...copyScrape,
  fetchedAt: "2026-12-08T00:00:00Z",
  transactions: [
    ...copyScrape.transactions,
    spending("deleted-salary", "bank-a", "2026-11-24", 50_000, SALARY, "給与"),
    spending("deleted-dinner", "card-main", "2026-11-21", -8_000, FOOD, "レストラン"),
  ],
};

const FIGURE_ROUTES = [
  "/api/summary?month=2026-11",
  "/api/summary?month=2026-12",
  "/api/cashflow?from=2026-09&to=2026-12",
  "/api/assets",
  "/api/balance-sheet",
  "/api/holdings",
  "/api/investment-history",
  "/api/net-worth-history",
  "/api/banks",
  "/api/card-settlements",
];

// Every figure, before and after the card gets a billing rule, so the
// derived settlement bank and the card estimates both show.
async function figuresOf(...scrapes: unknown[]) {
  await resetDatabase(env.DB);
  for (const scrape of scrapes) await ingest(scrape);
  const read = async (route: string) => [route, await (await asUser(route)).json()] as const;
  const before = Object.fromEntries(await Promise.all(FIGURE_ROUTES.map(read)));
  const configured = await asUser("/api/card-settlements/card-main", {
    method: "PUT",
    body: {
      bankExternalId: "bank-a",
      billing: { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 },
    },
  });
  expect(configured.status).toBe(200);
  const after = Object.fromEntries(
    await Promise.all(["/api/card-settlements", "/api/cash-forecast"].map(read)),
  );
  return { before, after };
}

async function transactionList(query: string) {
  const response = await asUser(`/api/transactions?${query}`);
  expect(response.status).toBe(200);
  return response.json<TransactionList>();
}

async function transactionIds(query: string) {
  return (await transactionList(query)).transactions.map((row) => row.externalId);
}

describe("the copy of MoneyForward's 明細", () => {
  it("leaves every figure as it was without the 計算対象外 rows, the other account types and the deleted rows", async () => {
    const legacy = await figuresOf(legacyScrape);
    const copy = await figuresOf(copyScrape);
    const copyAfterDeletion = await figuresOf(copyScrapeWithDeletedRows, copyScrape);

    expect(copy).toEqual(legacy);
    expect(copyAfterDeletion).toEqual(legacy);
    // The forecast holds each kind of flow the added rows could disturb.
    expect(legacy.after["/api/cash-forecast"]).toMatchObject({
      total: {
        events: expect.arrayContaining(
          ["card_withdrawal", "loan_repayment", "income", "periodic"].map((kind) =>
            expect.objectContaining({ kind }),
          ),
        ),
      },
    });
    // And the copy holds the added rows, but not the deleted ones.
    const november = await transactionIds("month=2026-11&includeExcluded=true");
    expect(november).toEqual(
      expect.arrayContaining(["ex-salary", "ex-mortgage", "ex-card", "suica-1", "points-1"]),
    );
    expect(november).not.toContain("deleted-salary");
    expect(november).not.toContain("deleted-dinner");
  });
});

describe("GET /api/transactions", () => {
  it("lists a month of every account newest first, the 計算対象外 spending left out", async () => {
    await ingest(copyScrape);
    const november = await transactionList("month=2026-11");

    expect([november.from, november.to]).toEqual(["2026-11-01", "2026-11-30"]);
    expect(november.readAt).toBe("2026-12-09T00:00:00.000Z");
    expect(november.moneyforwardUrl).toBe(
      "https://moneyforward.com/cf?from=2026/11/01&month=11&year=2026",
    );
    expect(november.transactions[0]).toEqual({
      externalId: "pay-card",
      date: "2026-11-27",
      amount: -30_000,
      description: "口座振替 カード",
      categoryMajor: "振替",
      categoryMinor: null,
      isTransfer: true,
      excluded: true,
      account: { externalId: "bank-a", name: "普通預金", type: "bank" },
      counterpart: { externalId: "card-main", name: "メインカード", type: "card" },
    });
    expect(november.transactions.map((row) => row.externalId)).toEqual(
      expect.arrayContaining(["suica-1", "suica-charged", "points-1", "charge-2"]),
    );
    expect(november.transactions.map((row) => row.externalId)).not.toEqual(
      expect.arrayContaining(["ex-salary"]),
    );
    expect(await transactionIds("month=2026-11&includeExcluded=true")).toEqual(
      expect.arrayContaining(["ex-salary", "ex-mortgage", "ex-card"]),
    );
  });

  it("narrows by account, category, kind and description", async () => {
    await ingest(copyScrape);

    expect(await transactionIds("month=2026-11&account=suica")).toEqual([
      "suica-1",
      "suica-charged",
    ]);
    expect(await transactionIds("month=2026-11&category=住宅&includeExcluded=true")).toEqual([
      "ex-mortgage",
      "mortgage-2",
    ]);
    expect(await transactionIds("month=2026-11&kind=income")).toEqual(["salary-2", "points-1"]);
    expect(await transactionIds("month=2026-11&kind=expense&account=card-main")).toEqual([
      "card-2",
      "card-1",
    ]);
    expect(await transactionIds("month=2026-12&kind=transfer")).toEqual(["charge-3"]);
    expect(await transactionIds("month=2026-11&kind=transfer&account=bank-a")).toEqual([
      "pay-card",
      "move-2",
    ]);
    expect(await transactionIds(`month=2026-11&q=${encodeURIComponent("ローン")}`)).toEqual([
      "mortgage-2",
    ]);
  });

  it("lists the days from through to, both included, instead of a month", async () => {
    await ingest(copyScrape);
    const range = await transactionList("from=2026-11-27&to=2026-12-01&includeExcluded=true");

    expect([range.from, range.to]).toEqual(["2026-11-27", "2026-12-01"]);
    expect(range.moneyforwardUrl).toBe(
      "https://moneyforward.com/cf?from=2026/11/01&month=11&year=2026",
    );
    expect(range.transactions.map((row) => row.date)).toEqual([
      "2026-12-01",
      "2026-12-01",
      "2026-11-28",
      "2026-11-27",
      "2026-11-27",
    ]);
    expect(range.transactions.map((row) => row.externalId).toSorted()).toEqual([
      "ex-electricity",
      "ex-mortgage",
      "mortgage-2",
      "pay-card",
      "wallet-1",
    ]);
  });

  it("serves a range of up to 366 days past from", async () => {
    expect((await asUser("/api/transactions?from=2026-01-01&to=2027-01-02")).status).toBe(200);
    expect((await asUser("/api/transactions?from=2026-11-30&to=2026-11-30")).status).toBe(200);
  });

  it("totals the screen's month as the monthly summary does", async () => {
    await ingest(copyScrape);
    for (const month of ["2026-11", "2026-12"]) {
      const list = await transactionList(`month=${month}&includeExcluded=true`);
      const summary = await (await asUser(`/api/summary?month=${month}`)).json<MonthlySummary>();

      expect(totalsOf(filterRows(list.transactions, NO_FILTERS))).toEqual({
        income: summary.income,
        expense: summary.expense,
        net: summary.net,
      });
    }
  });

  it.each([
    ["no month", ""],
    ["both a month and a range", "month=2026-11&from=2026-11-01&to=2026-11-30"],
    ["from without to", "from=2026-11-01"],
    ["a date that does not exist", "from=2026-11-31&to=2026-12-01"],
    ["to before from", "from=2026-11-02&to=2026-11-01"],
    ["more than 366 days", "from=2026-01-01&to=2027-01-03"],
    ["a malformed month", "month=2026-1"],
    ["an unknown kind", "month=2026-11&kind=refund"],
    ["an empty account", "month=2026-11&account="],
    ["a blank q", "month=2026-11&q=%20"],
    ["a q over 100 characters", `month=2026-11&q=${"x".repeat(101)}`],
    ["includeExcluded other than true or false", "month=2026-11&includeExcluded=1"],
  ])("rejects %s with 400", async (_, query) => {
    expect((await asUser(`/api/transactions?${query}`)).status).toBe(400);
  });

  it("forbids the ingest service token", async () => {
    const response = await send("/api/transactions?month=2026-11", {
      token: await sign(ingestClaims),
    });
    expect(response.status).toBe(403);
  });
});

// What the 明細 screen lists when a drill-down opens `href`: the view its URL
// names, the rows it fetches for the period, narrowed as it narrows them.
async function rowsBehind(href: string) {
  const view = parseView(
    new URL(href, "https://example.com").searchParams,
    v.parse(yearMonthSchema, "2026-12"),
  );
  const response = await asUser(transactionsApiPath(view.period));
  expect(response.status).toBe(200);
  return filterRows((await response.json<TransactionList>()).transactions, view);
}

const NOVEMBER = v.parse(yearMonthSchema, "2026-11");
const sumOf = (rows: TransactionRow[]) => rows.reduce((sum, row) => sum + row.amount, 0);
const idsOf = (rows: TransactionRow[]) => rows.map((row) => row.externalId).toSorted();

describe("a drill-down", () => {
  it("lists exactly the rows behind each category of 収支", async () => {
    await ingest({
      ...copyScrape,
      transactions: [
        ...copyScrape.transactions,
        {
          ...spending("no-minor", "bank-a", "2026-11-12", 1_000, SALARY, "利息"),
          categoryMinor: null,
        },
      ],
    });
    const summary = await (await asUser("/api/summary?month=2026-11")).json<MonthlySummary>();

    for (const side of ["income", "expense"] as const) {
      for (const row of breakdown(summary, side)) {
        const rows = await rowsBehind(categoryHref(NOVEMBER, row));
        expect({ name: row.name, amount: sumOf(rows) * (side === "income" ? 1 : -1) }).toEqual({
          name: row.name,
          amount: row.amount,
        });
      }
    }
    const income = breakdown(summary, "income");
    const food = breakdown(summary, "expense").find((row) => row.categoryMajor === "食費");
    const noMinor = income.find((row) => row.categoryMinor === null);
    if (!food || !noMinor) throw new Error("no 食費 or 収入 without a minor");
    // suica-1 is 食費 of an e-money account, and ex-card is 計算対象外.
    expect(idsOf(await rowsBehind(categoryHref(NOVEMBER, food)))).toEqual(["card-1"]);
    expect(idsOf(await rowsBehind(categoryHref(NOVEMBER, noMinor)))).toEqual(["no-minor"]);
  });

  it("lists exactly the rows behind a month of 収支", async () => {
    await ingest(copyScrape);
    for (const month of ["2026-11", "2026-12"]) {
      const summary = await (await asUser(`/api/summary?month=${month}`)).json<MonthlySummary>();
      const rows = await rowsBehind(monthHref(v.parse(yearMonthSchema, month)));

      expect(totalsOf(rows)).toEqual({
        income: summary.income,
        expense: summary.expense,
        net: summary.net,
      });
      expect(sumOf(rows)).toBe(summary.net);
    }
  });

  it("lists exactly the rows a card estimate sums: a charge it bills, not its repayment", async () => {
    await ingest({
      ...copyScrape,
      transactions: [
        ...copyScrape.transactions,
        transfer(
          "card-charge",
          "card-main",
          "2026-12-03",
          -5_000,
          "suica",
          "モバイルSuicaチャージ",
        ),
        transfer("card-paid", "card-main", "2026-12-04", 9_000, "bank-a", "お支払い"),
      ],
    });
    await asUser("/api/card-settlements/card-main", {
      method: "PUT",
      body: {
        bankExternalId: "bank-a",
        billing: { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 },
      },
    });
    const forecast = await (await asUser("/api/cash-forecast")).json<CashForecast>();
    const estimate = forecast.total.events.find(
      (event) =>
        event.kind === "card_withdrawal" && event.basis.kind === "estimated" && event.basis.open,
    );
    const href = estimate && eventHref(estimate);
    if (!estimate || !href) throw new Error("no estimate");
    const rows = await rowsBehind(href);

    expect(idsOf(rows)).toEqual(["card-2", "card-3", "card-charge"]);
    expect(sumOf(rows)).toBe(estimate.amount);
  });

  it("lists exactly the payments a 見込み repeats, and no other row of its account", async () => {
    await ingest({
      ...copyScrape,
      transactions: [
        ...copyScrape.transactions,
        // The salary's description: a bonus off its schedule, a payment of
        // another minor, and a longer description.
        spending("bonus", "bank-a", "2026-10-09", 450_000, SALARY, "給与"),
        spending("award", "bank-a", "2026-10-31", 50_000, ["収入", "賞与"], "給与"),
        spending("fee", "bank-a", "2026-10-30", -220, ["通信費", "その他通信費"], "給与振込手数料"),
      ],
    });
    const forecast = await (await asUser("/api/cash-forecast")).json<CashForecast>();
    const expected = forecast.total.events.filter(
      (event) =>
        event.kind === "income" || event.kind === "loan_repayment" || event.kind === "periodic",
    );
    expect(expected.map((event) => event.kind)).toEqual(
      expect.arrayContaining(["income", "loan_repayment", "periodic"]),
    );

    for (const event of expected) {
      const href = eventHref(event);
      if (href === null) throw new Error("no link");
      const rows = await rowsBehind(href);
      const sizes = rows.map((row) => Math.abs(row.amount));

      expect({ event: event.description, rows: idsOf(rows) }).toEqual({
        event: event.description,
        rows: event.history.payments.toSorted(),
      });
      expect([Math.min(...sizes), Math.max(...sizes)]).toEqual([
        event.history.least,
        event.history.most,
      ]);
    }
    const salary = expected.find((event) => event.kind === "income");
    if (!salary) throw new Error("no salary");
    expect(idsOf(await rowsBehind(eventHref(salary) ?? "/transactions"))).toEqual([
      "salary-0",
      "salary-1",
      "salary-2",
    ]);
  });
});

describe("the age of the copy", () => {
  it("stays with a month's last read when a later run reads no /cf page", async () => {
    await ingest({ ...copyScrape, fetchedAt: "2026-12-01T00:00:00Z" });
    await ingest({ ...copyScrapeBase, accounts: copyScrape.accounts, transactions: [] });

    expect((await transactionList("month=2026-09")).readAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("stays with a month's last read when a later run reads only the newest month", async () => {
    await ingest({ ...copyScrape, fetchedAt: "2026-11-01T00:00:00Z" });
    // A run's parts land newest month first, so a run that failed after its
    // first part read December alone.
    await ingest({
      ...copyScrape,
      transactions: copyScrape.transactions.filter((row) => row.date.startsWith("2026-12")),
      cashFlowCoverage: {
        ...copyScrape.cashFlowCoverage,
        periods: [{ start: "2026-12-01", end: "2026-12-31" }],
      },
    });

    expect((await transactionList("month=2026-09")).readAt).toBe("2026-11-01T00:00:00.000Z");
    expect((await transactionList("month=2026-12")).readAt).toBe("2026-12-09T00:00:00.000Z");
    // A range across both reads takes the older.
    expect((await transactionList("from=2026-11-16&to=2026-12-15")).readAt).toBe(
      "2026-11-01T00:00:00.000Z",
    );
  });

  it("is unknown for a period with rows but no record of reading them", async () => {
    // A copy saved before the reads were recorded, or by a run that read no
    // /cf page.
    await ingest({ ...copyScrape, cashFlowCoverage: undefined });
    const november = await transactionList("month=2026-11");

    expect(november.transactions.length).toBeGreaterThan(0);
    expect(november.readAt).toBeNull();
  });
});

const readFreshness = async () => (await asUser("/api/assets/freshness")).json();

const loadTotalFloor = async () =>
  (await (await asUser("/api/cash-forecast")).json<CashForecast>()).total.floor;
