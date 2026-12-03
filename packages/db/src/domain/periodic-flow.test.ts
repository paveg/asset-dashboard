import { expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, yenSchema } from "../types.ts";
import { dayInMonth, nextWeekday } from "./calendar.ts";
import type { BankTransaction } from "./monthly-series.ts";
import { expectedPeriodicFlows } from "./periodic-flow.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const yen = (amount: number) => v.parse(yenSchema, amount);

function row(date: string, amount: number, overrides: Partial<BankTransaction> = {}) {
  return {
    accountExternalId: "bank",
    date: day(date),
    amount: yen(amount),
    categoryMajor: "水道・光熱費",
    categoryMinor: "水道代",
    description: "水道料金",
    isTransfer: false,
    counterpart: null,
    ...overrides,
  } satisfies BankTransaction;
}

function transfer(
  date: string,
  amount: number,
  to: { externalId: string; type: "bank" | "card" | "securities" } | null,
) {
  return row(date, amount, {
    categoryMajor: "振替",
    categoryMinor: null,
    description: "定額自動振替",
    isTransfer: true,
    counterpart: to,
  });
}

function expected(
  transactions: BankTransaction[],
  { today = "2026-12-03", to = "2027-01-31" }: { today?: string; to?: string } = {},
) {
  return expectedPeriodicFlows({ today: day(today), to: day(to), transactions });
}

function flowsOf(transactions: BankTransaction[], range?: { today?: string; to?: string }) {
  return expected(transactions, range).map(({ date, amount }) => ({ date, amount }));
}

// Today is Thursday 2026-12-03, so September through November decide which
// series pay monthly.
it("expects a utility bill at the largest of its latest months", () => {
  // 2026-11-15 is a Sunday, so November's posted on Monday the 16th.
  const bill = [row("2026-09-15", -2_233), row("2026-10-15", -3_300), row("2026-11-16", -2_810)];

  expect(expected(bill)).toEqual([
    {
      accountExternalId: "bank",
      description: "水道料金",
      categoryMinor: "水道代",
      date: "2026-12-15",
      amount: -3_300,
      history: { months: 3, first: "2026-09-15", last: "2026-11-16", least: 2_233, most: 3_300 },
      transferAccountExternalId: null,
    },
    expect.objectContaining({ date: "2027-01-15", amount: -3_300 }),
  ]);
});

function subscription(date: string) {
  return row(date, -1_490, {
    categoryMajor: "通信費",
    categoryMinor: "情報サービス",
    description: "動画配信",
  });
}

it("expects a subscription each month until this month's posts", () => {
  const history = [
    subscription("2026-09-01"),
    subscription("2026-10-01"),
    subscription("2026-11-02"),
  ];

  // December's, due on the 1st, has not posted by the 3rd, so it is still owed today.
  expect(flowsOf(history)).toEqual([
    { date: "2026-12-03", amount: -1_490 },
    { date: "2027-01-01", amount: -1_490 },
  ]);
  expect(flowsOf([...history, subscription("2026-12-01")])).toEqual([
    { date: "2027-01-01", amount: -1_490 },
  ]);
});

it("still expects last month's bill that has not posted when the month turns", () => {
  expect(
    flowsOf([row("2026-09-30", -5_000), row("2026-10-30", -5_000)], {
      today: "2026-12-01",
      to: "2026-12-31",
    }),
  ).toEqual([
    { date: "2026-12-01", amount: -5_000 },
    { date: "2026-12-30", amount: -5_000 },
  ]);
});

it("expects a transfer between two banks from the bank it leaves, naming the other", () => {
  const savings = { externalId: "savings", type: "bank" } as const;
  const leaving = ["2026-09-25", "2026-10-26", "2026-11-25"].map((date) =>
    transfer(date, -50_000, savings),
  );
  const reaching = ["2026-09-25", "2026-10-26", "2026-11-25"]
    .map((date) => transfer(date, 50_000, { externalId: "bank", type: "bank" }))
    .map((inflow) => ({ ...inflow, accountExternalId: "savings" }));

  expect(expected([...leaving, ...reaching], { to: "2026-12-31" })).toEqual([
    {
      accountExternalId: "bank",
      description: "定額自動振替",
      categoryMinor: "振替",
      date: "2026-12-25",
      amount: -50_000,
      history: { months: 3, first: "2026-09-25", last: "2026-11-25", least: 50_000, most: 50_000 },
      transferAccountExternalId: "savings",
    },
  ]);
});

it("expects a transfer to securities as leaving the banks", () => {
  const nisa = { externalId: "nisa", type: "securities" } as const;

  expect(
    expected(
      ["2026-09-28", "2026-10-27", "2026-11-27"].map((date) => transfer(date, -30_000, nisa)),
      { to: "2026-12-31" },
    ).map(({ date, amount, transferAccountExternalId }) => ({
      date,
      amount,
      transferAccountExternalId,
    })),
  ).toEqual([{ date: "2026-12-28", amount: -30_000, transferAccountExternalId: null }]);
});

function monthly(overrides: Partial<BankTransaction>, amount = -40_000) {
  return ["2026-09-28", "2026-10-27", "2026-11-27"].map((date) => row(date, amount, overrides));
}

it("leaves out card withdrawals, transfers to unknown accounts, loans and incomes", () => {
  expect(
    expected([
      ...monthly({ isTransfer: true, counterpart: { externalId: "card", type: "card" } }),
      ...monthly({ categoryMajor: "現金・カード", categoryMinor: "カード引き落とし" }),
      ...monthly({ isTransfer: true, counterpart: null }),
      ...monthly({ categoryMajor: "自動車", categoryMinor: "自動車ローン" }),
      ...monthly({ categoryMajor: "収入", categoryMinor: "給与" }, 300_000),
      ...monthly({ categoryMajor: "収入", categoryMinor: "不明な入金" }, 30_000),
      ...monthly({ isTransfer: true, counterpart: { externalId: "card", type: "card" } }, 5_000),
    ]),
  ).toEqual([]);
});

function refund(date: string, amount: number) {
  return row(date, amount, {
    categoryMajor: "通信費",
    categoryMinor: "携帯電話",
    description: "割引返金",
  });
}

it("expects an inflow like an income: at its least, and only on or after its day", () => {
  const history = [
    refund("2026-09-10", 1_200),
    refund("2026-10-09", 1_000),
    refund("2026-11-10", 1_100),
  ];

  expect(flowsOf(history, { to: "2026-12-31" })).toEqual([{ date: "2026-12-10", amount: 1_000 }]);
  // Its day passed without it: unlike a bill, it is not assumed to come later.
  expect(flowsOf(history, { today: "2026-12-11", to: "2026-12-31" })).toEqual([]);
});

it("does not expect a bill that doubled within the history", () => {
  expect(
    flowsOf([row("2026-09-15", -2_000), row("2026-10-15", -4_000), row("2026-11-16", -3_000)]),
  ).toEqual([]);
});

it("does not expect a payment that came once, or in one of the three months", () => {
  expect(flowsOf([row("2026-11-16", -3_000)])).toEqual([]);
  expect(flowsOf([row("2026-08-17", -3_000), row("2026-11-16", -3_000)])).toEqual([]);
});

// A linear congruential generator, so every run draws the same histories.
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

const HISTORY = ["2026-09", "2026-10", "2026-11"];
const randomDay = (random: () => number, month: string) =>
  `${month}-${String(1 + Math.floor(random() * 30)).padStart(2, "0")}`;

for (const { what, category, amountOf, least, choices } of [
  {
    what: "ATM withdrawals of round amounts, one to three a month",
    category: ["現金・カード", "ATM引き出し"],
    amountOf: (random: () => number) => -10_000 * (1 + Math.floor(random() * 5)),
    least: 1,
    choices: 3,
  },
  {
    what: "debit card purchases, two to seven a month",
    category: ["食費", "食料品"],
    amountOf: (random: () => number) => -(500 + Math.floor(random() * 20_000)),
    least: 2,
    choices: 6,
  },
  {
    what: "inflows, one to three a month",
    category: ["未分類", "未分類"],
    amountOf: (random: () => number) => 5_000 + Math.floor(random() * 90_000),
    least: 1,
    choices: 3,
  },
]) {
  it(`expects hardly any series of ${what} on random days`, () => {
    const random = seeded(1);
    const runs = 2000;
    let expectedRuns = 0;
    for (let run = 0; run < runs; run++) {
      const rows = HISTORY.flatMap((month) =>
        Array.from({ length: least + Math.floor(random() * choices) }, () =>
          row(randomDay(random, month), amountOf(random), {
            categoryMajor: category[0],
            categoryMinor: category[1],
            description: what,
          }),
        ),
      );
      if (expected(rows).length > 0) expectedRuns++;
    }

    expect(expectedRuns).toBeLessThanOrEqual(runs / 100);
  }, 120_000);
}

it("expects every bill that varies by up to a fifth, whatever its day", () => {
  const random = seeded(1);
  for (let run = 0; run < 300; run++) {
    const dueDay = 1 + Math.floor(random() * 31);
    const usual = 2_000 + Math.floor(random() * 20_000);
    const history = HISTORY.map((month) =>
      row(
        nextWeekday(dayInMonth(v.parse(yearMonthSchema, month), dueDay)),
        -Math.round(usual * (0.8 + 0.4 * random())),
      ),
    );

    expect(expected(history)).not.toEqual([]);
  }
}, 60_000);
