import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { scrapeResultSchema, yearMonthSchema } from "./types.ts";

const transaction = {
  externalId: "tx-1",
  accountExternalId: "bank",
  date: "2026-11-01",
  amount: -1_200,
  categoryMajor: "食費",
  categoryMinor: null,
  description: "lunch",
  isTransfer: false,
  counterpartAccountExternalId: null as string | null,
};

const wellFormed = {
  fetchedAt: "2026-12-01T00:00:00Z",
  accounts: [
    { externalId: "bank", name: "Main", institution: "Test Bank", type: "bank" },
    { externalId: "card", name: "Card", institution: "Test Card", type: "card" },
    { externalId: "securities", name: "NISA", institution: "Test Securities", type: "securities" },
  ],
  transactions: [transaction],
  snapshots: [],
  holdings: [
    { externalId: "fund", accountExternalId: "securities", name: "Fund", kind: "投資信託" },
  ],
  holdingSnapshots: [
    {
      holdingExternalId: "fund",
      date: "2026-11-30",
      value: 110_000,
      cost: 100_000,
      dailyChange: null,
    },
  ],
  cardWithdrawals: [
    {
      cardAccountExternalId: "card",
      statementMonth: "2026-11",
      date: "2026-12-10",
      amount: 50_000,
      confirmed: false,
    },
  ],
  assetHistory: [
    { date: "2013-11-30", category: "預金・現金", amount: 100_000 },
    { date: "2026-12-01", category: "預金・現金", amount: 500_000 },
    { date: "2026-12-01", category: "投資信託", amount: 0 },
  ],
  liabilities: {
    date: "2026-12-03",
    items: [
      {
        category: "クレジットカード利用残高",
        name: "ご利用残高",
        institution: "Card A",
        amount: 0,
      },
      {
        category: "クレジットカード利用残高",
        name: "ご利用残高",
        institution: "Card B",
        amount: 12_000,
      },
    ],
  },
};

function withTransaction(override: Partial<typeof transaction>) {
  return { ...wellFormed, transactions: [{ ...transaction, ...override }] };
}

function withWithdrawal(override: Partial<(typeof wellFormed.cardWithdrawals)[number]>) {
  return {
    ...wellFormed,
    cardWithdrawals: [
      ...wellFormed.cardWithdrawals,
      { ...wellFormed.cardWithdrawals[0], ...override },
    ],
  };
}

describe("scrapeResultSchema", () => {
  // Defaulting a missing link to null would make an ingest from an older
  // crawler erase every stored link, and with it each derived settlement bank.
  it("rejects a transaction that leaves out its counterpart", () => {
    const { counterpartAccountExternalId: _, ...withoutCounterpart } = transaction;
    expect(
      v.safeParse(scrapeResultSchema, { ...wellFormed, transactions: [withoutCounterpart] })
        .success,
    ).toBe(false);
  });

  it("accepts a well-formed result", () => {
    expect(v.safeParse(scrapeResultSchema, wellFormed).success).toBe(true);
  });

  // Two cards from one issuer can both read ご利用残高 with the same
  // institution, and the page is still valid.
  it("accepts two liabilities that share every label", () => {
    const [card] = wellFormed.liabilities.items;
    const liabilities = { date: "2026-12-03", items: [card, { ...card, amount: 1 }] };
    expect(v.safeParse(scrapeResultSchema, { ...wellFormed, liabilities }).success).toBe(true);
  });

  it.each([
    ["an empty liability list", { date: "2026-12-03", items: [] }],
    ["no liability list", null],
  ])("accepts %s", (_, liabilities) => {
    expect(v.safeParse(scrapeResultSchema, { ...wellFormed, liabilities }).success).toBe(true);
  });

  it.each([
    ["a fractional amount", withTransaction({ amount: -1.5 })],
    ["an impossible date", withTransaction({ date: "2026-02-30" })],
    ["a month that does not exist", withTransaction({ date: "2026-13-01" })],
    ["an account missing from the result", withTransaction({ accountExternalId: "missing" })],
    [
      "a transfer to an account missing from the result",
      withTransaction({ counterpartAccountExternalId: "missing" }),
    ],
    [
      "a holding snapshot of a holding missing from the result",
      {
        ...wellFormed,
        holdingSnapshots: [{ ...wellFormed.holdingSnapshots[0], holdingExternalId: "missing" }],
      },
    ],
    [
      "a card withdrawal on a bank account",
      withWithdrawal({ cardAccountExternalId: "bank", statementMonth: "2026-10" }),
    ],
    ["a negative card withdrawal", withWithdrawal({ amount: -1, statementMonth: "2026-10" })],
    ["a card withdrawal without a statement month", withWithdrawal({ statementMonth: "2026-13" })],
    ["two withdrawals of one card statement", withWithdrawal({ amount: 1, date: "2026-12-11" })],
    [
      "two amounts for one asset history date and category",
      {
        ...wellFormed,
        assetHistory: [...wellFormed.assetHistory, { ...wellFormed.assetHistory[0], amount: 1 }],
      },
    ],
    [
      "an asset history date that does not exist",
      { ...wellFormed, assetHistory: [{ date: "2013-11-31", category: "預金・現金", amount: 1 }] },
    ],
    [
      "a liability without an institution",
      {
        ...wellFormed,
        liabilities: {
          ...wellFormed.liabilities,
          items: [{ ...wellFormed.liabilities.items[0], institution: "" }],
        },
      },
    ],
    ["a liability list without a date", { ...wellFormed, liabilities: { items: [] } }],
    ["a fetchedAt offset without minutes", { ...wellFormed, fetchedAt: "2026-12-01T00:00:00+09" }],
    [
      "a fetchedAt on a date that does not exist",
      { ...wellFormed, fetchedAt: "2026-02-31T00:00:00Z" },
    ],
  ])("rejects %s", (_, input) => {
    expect(v.safeParse(scrapeResultSchema, input).success).toBe(false);
  });

  it.each([
    "2026-12-01T09:00:00+09:00",
    "2026-12-01T09:00:00+0900",
    "2026-12-01 00:00:00.123456789Z",
  ])("accepts the fetchedAt %s", (fetchedAt) => {
    expect(v.safeParse(scrapeResultSchema, { ...wellFormed, fetchedAt }).success).toBe(true);
  });
});

describe("yearMonthSchema", () => {
  it("accepts YYYY-MM", () => {
    expect(v.safeParse(yearMonthSchema, "2026-11").success).toBe(true);
  });

  it.each(["2026-13", "2026-1", "bad", "2026-11-01"])("rejects %s", (value) => {
    expect(v.safeParse(yearMonthSchema, value).success).toBe(false);
  });
});
