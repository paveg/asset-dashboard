import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import { expect, it } from "vitest";
import { ACCOUNTS, scrapeResult } from "../../test/scrape-result.ts";
import { dayInMonth } from "../domain/calendar.ts";
import { createDb } from "../index.ts";
import { getMonthlySummary } from "../queries/monthly-summary.ts";
import { listTransactions } from "../queries/transactions.ts";
import {
  accounts,
  assetHistory,
  assetSnapshots,
  cardWithdrawals,
  holdings,
  holdingSnapshots,
  liabilitySnapshots,
  transactions,
} from "../schema.ts";
import { isoDateSchema, yearMonthSchema } from "../types.ts";
import { saveScrapeResult } from "./save-scrape-result.ts";

const db = createDb(env.DB);

async function readAllRows() {
  return {
    accounts: await db.select().from(accounts),
    transactions: await db.select().from(transactions),
    snapshots: await db.select().from(assetSnapshots),
    holdings: await db.select().from(holdings),
    holdingSnapshots: await db.select().from(holdingSnapshots),
    cardWithdrawals: await db.select().from(cardWithdrawals),
    assetHistory: await db.select().from(assetHistory),
    liabilities: await db.select().from(liabilitySnapshots),
  };
}

async function historyRows() {
  return db.select().from(assetHistory).orderBy(assetHistory.date, assetHistory.category);
}

async function withdrawalRows() {
  const rows = await db.select().from(cardWithdrawals);
  return rows.map(({ cardAccountId: _card, ...row }) => row);
}

async function withdrawalDates() {
  const rows = await db.select().from(cardWithdrawals).orderBy(cardWithdrawals.date);
  return rows.map(({ date, amount }) => ({ date, amount }));
}

const months = Array.from({ length: 12 }, (_, index) => {
  const end = new Date(Date.UTC(2025, 12 + index, 0));
  return end.toISOString().slice(0, 10);
});

// 157 month ends from 2013-11, more dates than one statement binds.
const historyDates = Array.from({ length: 157 }, (_, index) =>
  new Date(Date.UTC(2013, 11 + index, 0)).toISOString().slice(0, 10),
);

const result = scrapeResult({
  transactions: Array.from({ length: 30 }, (_, index) => ({
    externalId: `tx-${index}`,
    date: `2026-11-${String((index % 28) + 1).padStart(2, "0")}`,
    amount: -(index + 1) * 100,
    categoryMajor: "食費",
  })),
  snapshots: [
    { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 500_000 },
  ],
  holdings: [{ externalId: "fund" }, { externalId: "stock", kind: "株式" }],
  holdingSnapshots: months.flatMap((date, index) => [
    {
      holdingExternalId: "fund",
      date,
      value: 100_000 + index * 1_000,
      cost: 90_000,
      dailyChange: index,
    },
    { holdingExternalId: "stock", date, value: 50_000, cost: 60_000 },
  ]),
  cardWithdrawals: [
    { statementMonth: "2026-10", date: "2026-11-10", amount: 80_000 },
    { statementMonth: "2026-11", date: "2026-12-10", amount: 90_000, confirmed: false },
  ],
  assetHistory: historyDates.flatMap((date, index) => [
    { date, category: "預金・現金", amount: 1_000_000 + index },
    { date, category: "投資信託", amount: index * 10_000 },
    { date, category: "暗号資産", amount: 0 },
  ]),
  liabilities: {
    date: "2026-12-03",
    items: Array.from({ length: 30 }, (_, index) => ({
      category: index === 0 ? "その他" : "クレジットカード利用残高",
      name: index === 0 ? "ローン" : "ご利用残高",
      institution: `Lender ${index % 10}`,
      amount: index * 1_000,
    })),
  },
});

it("leaves the same rows when the same result is saved twice", async () => {
  await saveScrapeResult(db, result);
  const afterFirstSave = await readAllRows();
  await saveScrapeResult(db, result);

  expect(await readAllRows()).toEqual(afterFirstSave);
  expect(afterFirstSave.accounts).toHaveLength(ACCOUNTS.length);
  expect(afterFirstSave.transactions).toHaveLength(30);
  expect(afterFirstSave.snapshots).toHaveLength(1);
  expect(afterFirstSave.holdings).toHaveLength(2);
  expect(afterFirstSave.holdingSnapshots).toHaveLength(24);
  expect(afterFirstSave.cardWithdrawals).toHaveLength(2);
  expect(afterFirstSave.assetHistory).toHaveLength(157 * 3);
  expect(afterFirstSave.liabilities).toEqual([result.liabilities]);
});

it("replaces the categories of each asset history date it lists and keeps other dates", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      assetHistory: [
        { date: "2026-10-31", category: "預金・現金", amount: 500_000 },
        { date: "2026-11-30", category: "預金・現金", amount: 600_000 },
        { date: "2026-11-30", category: "暗号資産", amount: 10_000 },
      ],
    }),
  );
  await saveScrapeResult(
    db,
    scrapeResult({
      assetHistory: [
        { date: "2026-11-30", category: "預金・現金", amount: 650_000 },
        { date: "2026-11-30", category: "株式(現物)", amount: 20_000 },
      ],
    }),
  );

  expect(await historyRows()).toEqual([
    { date: "2026-10-31", category: "預金・現金", amount: 500_000 },
    { date: "2026-11-30", category: "株式(現物)", amount: 20_000 },
    { date: "2026-11-30", category: "預金・現金", amount: 650_000 },
  ]);
});

const card = (institution: string, amount: number) => ({
  category: "クレジットカード利用残高",
  name: "ご利用残高",
  institution,
  amount,
});

it("replaces the liability list of its date, even with an empty one, and keeps other dates", async () => {
  const earlier = { date: "2026-12-02", items: [card("Card A", 10_000)] };
  await saveScrapeResult(db, scrapeResult({ liabilities: earlier }));
  await saveScrapeResult(
    db,
    scrapeResult({
      liabilities: { date: "2026-12-03", items: [card("Card A", 20_000), card("Card B", 5_000)] },
    }),
  );
  await saveScrapeResult(db, scrapeResult({ liabilities: { date: "2026-12-03", items: [] } }));
  await saveScrapeResult(db, scrapeResult({ liabilities: null }));

  expect(await db.select().from(liabilitySnapshots).orderBy(liabilitySnapshots.date)).toEqual([
    earlier,
    { date: "2026-12-03", items: [] },
  ]);
});

it("updates a re-saved transaction in place", async () => {
  await saveScrapeResult(db, result);
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "tx-0", date: "2026-11-01", amount: -999, categoryMajor: "日用品" },
      ],
    }),
  );

  const rows = await db.select().from(transactions);
  expect(rows).toHaveLength(30);
  expect(rows.find((row) => row.externalId === "tx-0")).toMatchObject({
    amount: -999,
    categoryMajor: "日用品",
  });
});

function cardPayment(counterpartAccountExternalId: string | null) {
  return scrapeResult({
    transactions: [
      {
        externalId: "card-payment",
        date: "2026-11-27",
        amount: -42_000,
        categoryMajor: "振替",
        isTransfer: true,
        counterpartAccountExternalId,
      },
    ],
  });
}

it("links a transfer to its other side and relinks it on a re-save", async () => {
  const counterpart = async () => {
    const [row] = await db
      .select({ externalId: accounts.externalId })
      .from(transactions)
      .leftJoin(accounts, eq(accounts.id, transactions.counterpartAccountId));
    return row?.externalId ?? null;
  };

  await saveScrapeResult(db, cardPayment("card"));
  const linked = await counterpart();
  await saveScrapeResult(db, cardPayment(null));

  expect(linked).toBe("card");
  expect(await counterpart()).toBeNull();
});

it("replaces a card's upcoming withdrawals and keeps its past ones", async () => {
  await saveScrapeResult(db, result);
  await saveScrapeResult(
    db,
    scrapeResult({
      fetchedAt: "2026-12-02T00:00:00Z",
      cardWithdrawals: [{ statementMonth: "2026-11", date: "2026-12-11", amount: 95_000 }],
    }),
  );

  expect(await withdrawalDates()).toEqual([
    { date: "2026-11-10", amount: 80_000 },
    { date: "2026-12-11", amount: 95_000 },
  ]);
});

const OCTOBER = { start: "2026-10-01", end: "2026-10-31" };

function read(fetchedAt: string, periods: { start: string; end: string }[]) {
  return scrapeResult({ fetchedAt, cashFlowCoverage: { accountExternalIds: ["bank"], periods } });
}

async function readAt(value: string, today = "2026-12-10") {
  return (await shownList(value, today)).readAt;
}

it("dates a month's copy by its latest read, in UTC, whatever order results come in", async () => {
  expect(await readAt("2026-11")).toBeNull();

  await saveScrapeResult(db, read("2026-12-04T00:52:00+09:00", [NOVEMBER]));
  expect(await readAt("2026-11")).toBe("2026-12-03T15:52:00.000Z");

  await saveScrapeResult(db, read("2026-12-02T10:00:00Z", [NOVEMBER]));
  expect(await readAt("2026-11")).toBe("2026-12-03T15:52:00.000Z");
  await saveScrapeResult(db, read("2026-12-05T00:00:00Z", [NOVEMBER]));
  expect(await readAt("2026-11")).toBe("2026-12-05T00:00:00.000Z");
});

it("keeps the age of a month a later run did not read", async () => {
  await saveScrapeResult(db, read("2026-12-01T00:00:00Z", [OCTOBER, NOVEMBER]));
  await saveScrapeResult(db, read("2026-12-09T00:00:00Z", [NOVEMBER]));
  // A run that read no /cf page saves balances only.
  await saveScrapeResult(db, scrapeResult({ fetchedAt: "2026-12-10T00:00:00Z" }));

  expect(await readAt("2026-10")).toBe("2026-12-01T00:00:00.000Z");
  expect(await readAt("2026-11")).toBe("2026-12-09T00:00:00.000Z");
});

it("dates days read at different times by the oldest read, and a day never read as unknown", async () => {
  await saveScrapeResult(db, read("2026-12-01T00:00:00Z", [OCTOBER]));
  await saveScrapeResult(db, read("2026-12-09T00:00:00Z", [NOVEMBER]));
  const range = (from: string, to: string) =>
    listTransactions(
      db,
      { from: date(from), to: date(to), includeExcluded: true },
      date("2026-12-10"),
    );

  expect((await range("2026-10-16", "2026-11-15")).readAt).toBe("2026-12-01T00:00:00.000Z");
  expect((await range("2026-11-16", "2026-11-30")).readAt).toBe("2026-12-09T00:00:00.000Z");
  expect((await range("2026-09-30", "2026-10-01")).readAt).toBeNull();
});

it("leaves out the days after today, which hold no 明細 yet", async () => {
  const early = { start: "2026-12-01", end: "2026-12-10" };
  await saveScrapeResult(db, read("2026-12-10T00:00:00Z", [early]));

  expect(await readAt("2026-12", "2026-12-10")).toBe("2026-12-10T00:00:00.000Z");
  expect(await readAt("2026-12", "2026-12-11")).toBeNull();
  expect(await readAt("2027-01", "2026-12-10")).toBeNull();
});

it("does not count a month whose page looked short as read", async () => {
  await saveScrapeResult(db, november(SIX_NOVEMBER_ROWS));
  await saveScrapeResult(
    db,
    scrapeResult({
      fetchedAt: "2026-12-09T00:00:00Z",
      transactions: [],
      cashFlowCoverage: bankCoverage(NOVEMBER),
    }),
  );

  expect(await readAt("2026-11")).toBe("2026-12-01T00:00:00.000Z");
});

it("starts the replaced schedule at fetchedAt's date in JST", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      cardWithdrawals: [
        { statementMonth: "2026-10", date: "2026-12-09", amount: 10_000 },
        { statementMonth: "2026-11", date: "2026-12-10", amount: 20_000 },
      ],
    }),
  );
  await saveScrapeResult(db, scrapeResult({ fetchedAt: "2026-12-09T15:30:00Z" }));

  expect(await withdrawalDates()).toEqual([{ date: "2026-12-09", amount: 10_000 }]);
});

it.each([
  {
    statementMonth: "2026-10",
    first: { fetchedAt: "2026-11-25T00:00:00Z", date: "2026-11-27" },
    second: { fetchedAt: "2026-12-01T00:00:00Z", date: "2026-11-30" },
  },
  {
    statementMonth: "2026-11",
    first: { fetchedAt: "2026-12-05T00:00:00Z", date: "2026-12-27" },
    second: { fetchedAt: "2026-12-28T00:00:00Z", date: "2026-12-28" },
  },
])(
  "keeps one row for a statement whose date moves from $first.date to $second.date after the old date passes",
  async ({ statementMonth, first, second }) => {
    for (const [scrape, confirmed] of [
      [first, false],
      [second, true],
    ] as const) {
      await saveScrapeResult(
        db,
        scrapeResult({
          fetchedAt: scrape.fetchedAt,
          cardWithdrawals: [{ statementMonth, date: scrape.date, amount: 80_000, confirmed }],
        }),
      );
    }

    expect(await withdrawalRows()).toEqual([
      { statementMonth, date: second.date, amount: 80_000, confirmed: true },
    ]);
  },
);

it("keeps the withdrawals of a card the result does not include", async () => {
  await saveScrapeResult(db, result);
  await saveScrapeResult(
    db,
    scrapeResult({
      fetchedAt: "2026-12-05T00:00:00Z",
      accounts: ACCOUNTS.filter((account) => account.type !== "card"),
    }),
  );

  expect(await withdrawalDates()).toEqual([
    { date: "2026-11-10", amount: 80_000 },
    { date: "2026-12-10", amount: 90_000 },
  ]);
});

async function storedTransactions() {
  return db
    .select({
      externalId: transactions.externalId,
      date: transactions.date,
      excluded: transactions.excluded,
    })
    .from(transactions)
    .orderBy(transactions.externalId);
}

const month = (value: string) => v.parse(yearMonthSchema, value);

const date = (value: string) => v.parse(isoDateSchema, value);

// The month's rows /api/transactions shows, 計算対象外 included.
function shownList(value: string, today = "2026-12-10") {
  return listTransactions(
    db,
    { from: dayInMonth(month(value), 1), to: dayInMonth(month(value), 31), includeExcluded: true },
    date(today),
  );
}

async function shownIds(value: string) {
  return (await shownList(value)).transactions.map((row) => row.externalId).toSorted();
}

const NOVEMBER = { start: "2026-11-01", end: "2026-11-30" };

function novemberRow(day: number) {
  return {
    externalId: `nov-${day}`,
    date: `2026-11-${String(day).padStart(2, "0")}`,
    amount: -1_000 * day,
    categoryMajor: "食費",
  };
}

const SIX_NOVEMBER_ROWS = [1, 2, 3, 4, 5, 6].map(novemberRow);

function bankCoverage(period: { start: string; end: string }) {
  return { accountExternalIds: ["bank"], periods: [period] };
}

function november(rows: ReturnType<typeof novemberRow>[]) {
  return scrapeResult({ transactions: rows, cashFlowCoverage: bankCoverage(NOVEMBER) });
}

it("hides a covered account's transaction the result leaves out, in the covered period only", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "bank-nov-kept", date: "2026-11-05", amount: -100, categoryMajor: "食費" },
        { externalId: "bank-nov-gone", date: "2026-11-30", amount: -200, categoryMajor: "食費" },
        { externalId: "bank-oct", date: "2026-10-31", amount: -300, categoryMajor: "食費" },
        {
          externalId: "card-nov-gone",
          accountExternalId: "card",
          date: "2026-11-01",
          amount: -400,
          categoryMajor: "食費",
        },
        {
          externalId: "savings-nov",
          accountExternalId: "savings",
          date: "2026-11-10",
          amount: -500,
          categoryMajor: "食費",
        },
      ],
    }),
  );
  const next = scrapeResult({
    transactions: [
      { externalId: "bank-nov-kept", date: "2026-11-05", amount: -100, categoryMajor: "食費" },
    ],
    cashFlowCoverage: { accountExternalIds: ["bank", "card"], periods: [NOVEMBER] },
  });
  await saveScrapeResult(db, next);
  const afterOnce = { nov: await shownIds("2026-11"), oct: await shownIds("2026-10") };
  await saveScrapeResult(db, next);

  expect(afterOnce).toEqual({ nov: ["bank-nov-kept", "savings-nov"], oct: ["bank-oct"] });
  expect({ nov: await shownIds("2026-11"), oct: await shownIds("2026-10") }).toEqual(afterOnce);
  expect((await getMonthlySummary(db, month("2026-11"))).expense).toBe(600);
});

it("hides nothing without coverage", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "nov", date: "2026-11-05", amount: -100, categoryMajor: "食費" },
      ],
    }),
  );
  await saveScrapeResult(db, scrapeResult({}));

  expect(await shownIds("2026-11")).toEqual(["nov"]);
});

it("keeps a month's rows past D1's limit on bound parameters and hides the one gone", async () => {
  const rows = Array.from({ length: 150 }, (_, index) => ({
    externalId: `tx-${String(index).padStart(3, "0")}`,
    date: `2026-11-${String((index % 30) + 1).padStart(2, "0")}`,
    amount: -100,
    categoryMajor: "食費",
  }));
  const coverage = { accountExternalIds: ["bank"], periods: [NOVEMBER] };
  await saveScrapeResult(db, scrapeResult({ transactions: rows, cashFlowCoverage: coverage }));
  await saveScrapeResult(
    db,
    scrapeResult({ transactions: rows.slice(1), cashFlowCoverage: coverage }),
  );

  const shown = await shownIds("2026-11");
  expect(shown).toHaveLength(149);
  expect(shown).not.toContain("tx-000");
});

it("hides the one row MoneyForward deleted from a month", async () => {
  await saveScrapeResult(db, november(SIX_NOVEMBER_ROWS));
  const saved = await saveScrapeResult(db, november(SIX_NOVEMBER_ROWS.slice(1)));

  expect(saved).toEqual({ deletionSkipped: [] });
  expect(await shownIds("2026-11")).toEqual(["nov-2", "nov-3", "nov-4", "nov-5", "nov-6"]);
  expect((await getMonthlySummary(db, month("2026-11"))).expense).toBe(20_000);
});

// A page that rendered without its rows, or with only some, must not take
// the month's stored rows with it.
it.each([
  ["no row", [], { stored: 6, missing: 6, listed: 0 }],
  ["two of six rows", SIX_NOVEMBER_ROWS.slice(0, 2), { stored: 6, missing: 4, listed: 2 }],
])("hides nothing when the month's page lists %s", async (_, rows, counts) => {
  await saveScrapeResult(db, november(SIX_NOVEMBER_ROWS));
  const before = await getMonthlySummary(db, month("2026-11"));
  const saved = await saveScrapeResult(db, november(rows));

  expect(saved).toEqual({ deletionSkipped: [{ ...NOVEMBER, ...counts }] });
  expect(await shownIds("2026-11")).toEqual(SIX_NOVEMBER_ROWS.map((row) => row.externalId));
  expect(await getMonthlySummary(db, month("2026-11"))).toEqual(before);
});

it("hides nothing when a month of few rows reads empty", async () => {
  await saveScrapeResult(db, november(SIX_NOVEMBER_ROWS.slice(0, 2)));
  const saved = await saveScrapeResult(db, november([]));

  expect(saved).toEqual({
    deletionSkipped: [{ ...NOVEMBER, stored: 2, missing: 2, listed: 0 }],
  });
  expect(await shownIds("2026-11")).toEqual(["nov-1", "nov-2"]);
});

it("hides nothing when the month's page lists only rows of other accounts or months", async () => {
  await saveScrapeResult(db, november(SIX_NOVEMBER_ROWS.slice(0, 2)));
  const elsewhere = [
    { externalId: "bank-oct", date: "2026-10-31", amount: -300, categoryMajor: "食費" },
    { externalId: "bank-dec", date: "2026-12-01", amount: -400, categoryMajor: "食費" },
    {
      externalId: "savings-nov",
      accountExternalId: "savings",
      date: "2026-11-10",
      amount: -500,
      categoryMajor: "食費",
    },
  ];
  const saved = await saveScrapeResult(db, november(elsewhere));

  expect(saved).toEqual({
    deletionSkipped: [{ ...NOVEMBER, stored: 2, missing: 2, listed: 0 }],
  });
  expect(await shownIds("2026-11")).toEqual(["nov-1", "nov-2", "savings-nov"]);
});

// A run reads the months up to today. MoneyForward re-dated nov-1 to October,
// which only a later, wider run reads.
it("shows a row re-dated into a month not read again once a run reads that month", async () => {
  const [first, second] = SIX_NOVEMBER_ROWS;
  if (!first || !second) throw new Error("no rows");
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [first, second],
      cashFlowCoverage: bankCoverage(NOVEMBER),
    }),
  );
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [second],
      cashFlowCoverage: bankCoverage(NOVEMBER),
    }),
  );
  const whileUnread = { oct: await shownIds("2026-10"), nov: await shownIds("2026-11") };
  expect(await storedTransactions()).toContainEqual({
    externalId: "nov-1",
    date: "2026-11-01",
    excluded: false,
  });
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [{ ...first, date: "2026-10-31" }],
      cashFlowCoverage: bankCoverage({ start: "2026-10-01", end: "2026-10-31" }),
    }),
  );

  expect(whileUnread).toEqual({ oct: [], nov: ["nov-2"] });
  expect({ oct: await shownIds("2026-10"), nov: await shownIds("2026-11") }).toEqual({
    oct: ["nov-1"],
    nov: ["nov-2"],
  });
  expect((await getMonthlySummary(db, month("2026-10"))).expense).toBe(1_000);
});

it("marks a stored row 計算対象外 once MoneyForward does", async () => {
  const row = { externalId: "dinner", date: "2026-11-05", amount: -5_000, categoryMajor: "食費" };
  await saveScrapeResult(db, scrapeResult({ transactions: [row] }));
  await saveScrapeResult(db, scrapeResult({ transactions: [{ ...row, excluded: true }] }));

  expect(await storedTransactions()).toEqual([
    { externalId: "dinner", date: "2026-11-05", excluded: true },
  ]);
});

// A crawler that predates excluded sends no such field.
it("keeps a stored row's 計算対象外 when the result does not say", async () => {
  const payment = {
    externalId: "pay-card",
    date: "2026-11-27",
    amount: -30_000,
    categoryMajor: "振替",
    isTransfer: true,
    counterpartAccountExternalId: "card",
  };
  const coffee = { externalId: "coffee", date: "2026-11-05", amount: -500, categoryMajor: "食費" };
  await saveScrapeResult(db, scrapeResult({ transactions: [{ ...payment, excluded: true }] }));
  await saveScrapeResult(db, scrapeResult({ transactions: [payment, coffee] }));

  expect(await storedTransactions()).toEqual([
    { externalId: "coffee", date: "2026-11-05", excluded: false },
    { externalId: "pay-card", date: "2026-11-27", excluded: true },
  ]);
});

it("saves nothing when one statement in the batch fails", async () => {
  const orphaned = {
    ...result,
    transactions: result.transactions.map((row) => ({ ...row, accountExternalId: "missing" })),
  };

  await expect(saveScrapeResult(db, orphaned)).rejects.toThrow(
    "NOT NULL constraint failed: transactions.account_id",
  );
  expect(await readAllRows()).toEqual({
    accounts: [],
    transactions: [],
    snapshots: [],
    holdings: [],
    holdingSnapshots: [],
    cardWithdrawals: [],
    assetHistory: [],
    liabilities: [],
  });
});
