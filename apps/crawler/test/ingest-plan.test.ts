import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitByMonth, summarize } from "../src/ingest-plan.ts";
import { buildScrapeResult } from "../src/moneyforward/build.ts";
import { redact } from "../src/redact.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/synthetic/${name}`, import.meta.url), "utf8");

const { result } = buildScrapeResult(
  {
    home: fixture("home.html"),
    portfolio: fixture("portfolio.html"),
    history: fixture("history.html"),
    liability: fixture("liability.html"),
    cashFlowMonths: [
      fixture("cash-flow-2026-11.html"),
      fixture("cash-flow-2026-01-custom-start.html"),
    ],
    cardDetails: [{ mfId: "cardCCC333", html: fixture("card-detail.html") }],
  },
  "2026-12-01T21:30:00.000Z",
);

describe("splitByMonth", () => {
  const parts = splitByMonth(result);

  it("sends each transaction month once, newest first", () => {
    expect(parts.map((part) => part.transactions.map((row) => row.externalId))).toEqual([
      ["mf-tx1001", "mf-tx1002", "mf-tx1003", "mf-tx1004", "mf-tx1006", "mf-tx1007"],
      ["mf-tx2002"],
      ["mf-tx2001"],
    ]);
  });

  it("covers in each part only the days of its month that a /cf period read", () => {
    expect(parts.map((part) => part.cashFlowCoverage.periods)).toEqual([
      [{ start: "2026-11-01", end: "2026-11-30" }],
      [{ start: "2026-01-01", end: "2026-01-24" }],
      [{ start: "2025-12-25", end: "2025-12-31" }],
    ]);
    for (const part of parts) {
      expect(part.cashFlowCoverage.accountExternalIds).toEqual(
        result.cashFlowCoverage.accountExternalIds,
      );
    }
  });

  it("sends a part for a month read with no transaction left, so its rows can go", () => {
    const empty = {
      ...result,
      transactions: result.transactions.filter((row) => !row.date.startsWith("2026-01")),
    };
    const months = splitByMonth(empty).map((part) => ({
      transactions: part.transactions.length,
      periods: part.cashFlowCoverage.periods,
    }));
    expect(months[1]).toEqual({
      transactions: 0,
      periods: [{ start: "2026-01-01", end: "2026-01-24" }],
    });
  });

  it("sends snapshots and holdings only with the newest month", () => {
    expect(parts.map((part) => part.snapshots.length > 0)).toEqual([true, false, false]);
    expect(parts.map((part) => part.holdingSnapshots.length > 0)).toEqual([true, false, false]);
  });

  it("sends the asset history once, with the newest month", () => {
    expect(parts.map((part) => part.assetHistory)).toEqual([result.assetHistory, [], []]);
  });

  it("sends the liabilities once, with the newest month", () => {
    expect(parts.map((part) => part.liabilities)).toEqual([result.liabilities, null, null]);
  });

  it("keeps every card's withdrawals in every part, so no part deletes them", () => {
    for (const part of parts) {
      expect(part.accounts).toEqual(result.accounts);
      expect(part.cardWithdrawals).toEqual(result.cardWithdrawals);
    }
  });
});

describe("summarize", () => {
  const output = JSON.stringify(summarize(result, splitByMonth(result).length), null, 2);

  it("reports counts and date ranges", () => {
    expect(JSON.parse(output)).toMatchObject({
      accounts: { count: 5, byType: { bank: 2, card: 1, securities: 1, point: 1 } },
      transactions: {
        count: 8,
        transfers: 3,
        excluded: 2,
        transfersWithCounterpart: 2,
        byMonth: { "2026-11": 6, "2026-01": 1, "2025-12": 1 },
        dates: { from: "2025-12-28", to: "2026-11-30" },
      },
      cashFlowCoverage: {
        accounts: 5,
        periods: [
          { start: "2026-11-01", end: "2026-11-30" },
          { start: "2025-12-25", end: "2026-01-24" },
        ],
      },
      snapshots: { count: 5, dates: { from: "2026-12-02", to: "2026-12-02" } },
      holdings: { count: 3 },
      cardWithdrawals: {
        count: 1,
        confirmed: 1,
        statementMonths: { from: "2026-11", to: "2026-11" },
        dates: { from: "2026-12-10", to: "2026-12-10" },
      },
      assetHistory: { count: 35, dateCount: 7, dates: { from: "2013-11-30", to: "2026-12-02" } },
      liabilities: { date: "2026-12-02", count: 4 },
      ingestRequests: 3,
    });
  });

  it("prints no amount and no name from the scrape", () => {
    const amounts = [
      ...result.transactions.map((row) => row.amount),
      ...result.snapshots.map((row) => row.amount),
      ...result.holdingSnapshots.flatMap((row) => [row.value, row.cost, row.dailyChange ?? 0]),
      ...result.cardWithdrawals.map((row) => row.amount),
      ...result.assetHistory.map((row) => row.amount),
      ...(result.liabilities?.items.map((row) => row.amount) ?? []),
    ]
      .map(Math.abs)
      .filter((amount) => amount >= 100);
    const names = [
      ...result.accounts.flatMap((row) => [row.name, row.institution]),
      ...result.transactions.flatMap((row) => [
        row.description,
        row.categoryMajor,
        row.categoryMinor ?? "",
      ]),
      ...result.snapshots.map((row) => row.category),
      ...result.holdings.flatMap((row) => [row.name, row.kind]),
      ...result.assetHistory.map((row) => row.category),
      ...(result.liabilities?.items.flatMap((row) => [row.category, row.name, row.institution]) ??
        []),
    ].filter(Boolean);

    expect(amounts.length).toBeGreaterThan(10);
    for (const amount of amounts) {
      expect(output).not.toContain(String(amount));
      expect(output).not.toContain(amount.toLocaleString("en-US"));
    }
    for (const name of names) expect(output).not.toContain(name);
  });
});

describe("redact", () => {
  it("replaces every secret in an error message", () => {
    expect(
      redact("login failed for me@example.com with hunter22 and 123456", [
        "me@example.com",
        "hunter22",
        "123456",
      ]),
    ).toBe("login failed for [redacted] with [redacted] and [redacted]");
  });

  it("replaces a secret that a URL in the message carries percent-encoded", () => {
    expect(
      redact('navigated to "https://id.example.test/confirm?email=me%40example.com&p=a%20b%2Fc"', [
        "me@example.com",
        "a b/c",
      ]),
    ).toBe('navigated to "https://id.example.test/confirm?email=[redacted]&p=[redacted]"');
  });
});
