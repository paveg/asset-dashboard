import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, yenSchema } from "../types.ts";
import { dayInMonth, nextWeekday } from "./calendar.ts";
import type { BankTransaction } from "./monthly-series.ts";
import {
  expectedPeriodicFlows,
  expectedStandingTransfers,
  periodicHistoryStart,
} from "./periodic-flow.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const yen = (amount: number) => v.parse(yenSchema, amount);

// externalId names the date and amount unless overridden.
function row(date: string, amount: number, overrides: Partial<BankTransaction> = {}) {
  const fields = {
    accountExternalId: "bank",
    date: day(date),
    amount: yen(amount),
    categoryMajor: "水道・光熱費",
    categoryMinor: "水道代",
    description: "水道料金",
    isTransfer: false,
    counterpart: null,
    ...overrides,
  };
  return { externalId: `${fields.date} ${fields.amount}`, ...fields } satisfies BankTransaction;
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
      history: {
        months: 3,
        first: "2026-09-15",
        last: "2026-11-16",
        least: 2_233,
        most: 3_300,
        payments: ["2026-09-15 -2233", "2026-10-15 -3300", "2026-11-16 -2810"],
      },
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
  // November's, due Monday 11/30, may still be debited up to 10 days late, so
  // August through October decide whether the bill pays monthly.
  expect(
    flowsOf([row("2026-08-31", -5_000), row("2026-09-30", -5_000), row("2026-10-30", -5_000)], {
      today: "2026-12-01",
      to: "2026-12-31",
    }),
  ).toEqual([
    { date: "2026-12-01", amount: -5_000 },
    { date: "2026-12-30", amount: -5_000 },
  ]);
});

it("stops expecting a bill that missed a month once it can no longer come late", () => {
  const history = [row("2026-08-31", -5_000), row("2026-09-30", -5_000), row("2026-10-30", -5_000)];

  // November's was due Monday 11/30 and nothing came by 12/10.
  expect(flowsOf(history, { today: "2026-12-11", to: "2026-12-31" })).toEqual([]);
});

const savings = { externalId: "savings", type: "bank" } as const;
const main = { externalId: "bank", type: "bank" } as const;

// A move from bank to savings on `date`, as each bank lists it: by default
// as a transfer to the other, or as `outflow` and `inflow` say.
function move(
  date: string,
  amount: number,
  {
    outflow = {},
    inflow = {},
  }: { outflow?: Partial<BankTransaction>; inflow?: Partial<BankTransaction> } = {},
): [BankTransaction, BankTransaction] {
  return [
    { ...transfer(date, -amount, savings), ...outflow },
    {
      ...transfer(date, amount, main),
      accountExternalId: "savings",
      description: "振込1 ヤマダハナコ",
      ...inflow,
    },
  ];
}

// Neither bank lists the move as a transfer.
const unflagged = {
  outflow: {
    categoryMajor: "未分類",
    categoryMinor: "未分類",
    description: "振込 ヤマダハナコ",
    isTransfer: false,
    counterpart: null,
  },
  inflow: {
    categoryMajor: "未分類",
    categoryMinor: "未分類",
    isTransfer: false,
    counterpart: null,
  },
};

const MOVE_DATES = ["2026-09-25", "2026-10-26", "2026-11-25"];

it("expects no side of a move between the user's banks, listed as a transfer or not", () => {
  for (const sides of [{}, unflagged]) {
    const moves = MOVE_DATES.flatMap((date) => move(date, 50_000, sides));

    expect(expected(moves)).toEqual([]);
    // Nor one side alone, though the other bank has not imported its side.
    for (const account of ["bank", "savings"]) {
      expect(
        expected(moves.filter((side) => side.accountExternalId === account && side.isTransfer)),
      ).toEqual([]);
    }
  }
});

it("expects no inflow, not even the same 振込 each month that no outflow explains", () => {
  const inflows = MOVE_DATES.map((date) =>
    row(date, 50_000, {
      accountExternalId: "savings",
      categoryMajor: "未分類",
      categoryMinor: "未分類",
      description: "振込 ヤマダジロウ",
    }),
  );
  expect(expected(inflows)).toEqual([]);
  // Nor with another bank's outflow of another amount, or 3 days apart.
  for (const outflow of [{ amount: yen(-49_000) }, { date: day("2026-09-22") }]) {
    const sides = { ...unflagged, outflow: { ...unflagged.outflow, ...outflow } };
    const history = [
      ...move("2026-09-25", 50_000, sides),
      ...move("2026-10-26", 50_000, unflagged).filter((side) => side.amount > 0),
      ...move("2026-11-25", 50_000, unflagged).filter((side) => side.amount > 0),
    ];

    expect(expected(history, { to: "2026-12-31" })).toEqual([]);
  }
});

it("expects no side of the user's moves, though one reached the other bank days later", () => {
  // In November, the bank it left listed it 3 days before.
  const history = [
    ...move("2026-09-25", 50_000, unflagged),
    ...move("2026-10-26", 50_000, unflagged),
    ...move("2026-11-25", 50_000, unflagged).map((side) =>
      side.amount < 0 ? { ...side, date: day("2026-11-22") } : side,
    ),
  ];

  expect(expected(history)).toEqual([]);
});

// An unclassified 80,000 that reached savings.
const toSavings = (date: string, description: string) =>
  row(date, 80_000, {
    accountExternalId: "savings",
    categoryMajor: "未分類",
    categoryMinor: "未分類",
    description,
  });

describe("a bill an inflow of its amount at another bank matches", () => {
  const rent = MOVE_DATES.map((date) =>
    row(date, -80_000, {
      categoryMajor: "住宅",
      categoryMinor: "家賃・地代",
      description: "ﾔﾁﾝ",
    }),
  );
  const rentFlows = [
    { date: "2026-12-25", amount: -80_000 },
    { date: "2027-01-25", amount: -80_000 },
  ];

  it("is still expected after one such inflow", () => {
    for (const other of [
      toSavings("2026-10-26", "振込 タナカ"),
      {
        ...toSavings("2026-11-24", "振込 カ)ホケン"),
        categoryMajor: "収入",
        categoryMinor: "臨時収入",
      },
    ]) {
      expect(flowsOf([...rent, other])).toEqual(rentFlows);
    }
  });

  it("is still expected, and no transfer, when a partner sends its amount each month", () => {
    const partner = MOVE_DATES.map((date) => toSavings(date, "振込 ヤマダジロウ"));

    expect(flowsOf([...rent, ...partner])).toEqual(rentFlows);
    expect(standing([...rent, ...partner])).toEqual([]);
  });

  it("is still expected when the user moves its amount between their banks that day", () => {
    const moves = MOVE_DATES.flatMap((date) => move(date, 80_000, unflagged));

    expect(flowsOf([...rent, ...moves], { to: "2026-12-31" })).toEqual(rentFlows.slice(0, 1));
  });
});

const standing = (transactions: BankTransaction[], range?: { today?: string; to?: string }) =>
  expectedStandingTransfers({
    today: day(range?.today ?? "2026-12-03"),
    to: day(range?.to ?? "2027-01-31"),
    transactions,
  });

const standingFlowsOf = (
  transactions: BankTransaction[],
  range?: { today?: string; to?: string },
) => standing(transactions, range).map(({ date, amount }) => ({ date, amount }));

// The sides each month's standing transfer is expected on, seen on 12/26.
const pendingOf = (transactions: BankTransaction[]) =>
  standing(transactions, { today: "2026-12-26" }).map(({ date, pending }) => ({
    date,
    pending,
  }));

describe("a standing transfer between the user's banks", () => {
  it("is expected on both sides, from the bank it leaves to the bank it reaches", () => {
    for (const sides of [{}, unflagged]) {
      expect(standing(MOVE_DATES.flatMap((date) => move(date, 50_000, sides)))).toEqual([
        {
          source: {
            accountExternalId: "bank",
            description: sides === unflagged ? "振込 ヤマダハナコ" : "定額自動振替",
            categoryMinor: sides === unflagged ? "未分類" : "振替",
          },
          destination: {
            accountExternalId: "savings",
            description: "振込1 ヤマダハナコ",
            categoryMinor: sides === unflagged ? "未分類" : "振替",
          },
          date: "2026-12-25",
          amount: 50_000,
          pending: "both",
          history: {
            months: 3,
            first: "2026-09-25",
            last: "2026-11-25",
            least: 50_000,
            most: 50_000,
            // The side that leaves.
            payments: ["2026-09-25 -50000", "2026-10-26 -50000", "2026-11-25 -50000"],
          },
        },
        expect.objectContaining({ date: "2027-01-25", amount: 50_000, pending: "both" }),
      ]);
    }
  });

  it("is expected only on the side a bank has not listed yet for the month", () => {
    const history = MOVE_DATES.flatMap((date) => move(date, 50_000));
    const [left, reached] = move("2026-12-25", 50_000);
    const january = { date: "2027-01-25", pending: "both" };

    expect(pendingOf([...history, left, reached])).toEqual([january]);
    expect(pendingOf([...history, left])).toEqual([
      { date: "2026-12-25", pending: "destination" },
      january,
    ]);
    expect(pendingOf([...history, reached])).toEqual([
      { date: "2026-12-25", pending: "source" },
      january,
    ]);
  });

  it("is still expected on both sides after an unrelated inflow of its amount", () => {
    for (const sides of [{}, unflagged]) {
      const history = MOVE_DATES.flatMap((date) => move(date, 50_000, sides));
      const payout = row("2026-12-18", 50_000, {
        accountExternalId: "savings",
        categoryMajor: "収入",
        categoryMinor: "臨時収入",
        description: "振込 カ)ホケン",
      });
      // The user's own move of its amount from a third bank.
      const fromWallet = move("2026-12-21", 50_000, unflagged).map((side) =>
        side.amount < 0 ? { ...side, accountExternalId: "wallet" } : side,
      );

      expect(pendingOf([...history, payout, ...fromWallet])).toEqual([
        { date: "2026-12-25", pending: "both" },
        { date: "2027-01-25", pending: "both" },
      ]);
    }
  });

  it("knows a move listed in half-width characters as the same one", () => {
    const halfWidth = {
      outflow: { ...unflagged.outflow, description: "ﾌﾘｺﾐ ﾔﾏﾀﾞﾊﾅｺ" },
      inflow: { ...unflagged.inflow, description: "ﾌﾘｺﾐ1 ﾔﾏﾀﾞ ﾊﾅｺ" },
    };
    const history = MOVE_DATES.flatMap((date) => move(date, 50_000, halfWidth));
    const other = row("2026-12-01", 50_000, {
      accountExternalId: "savings",
      categoryMajor: "未分類",
      categoryMinor: "未分類",
      description: "ﾍﾝｷﾝ ｽｽﾞｷ",
    });

    expect(pendingOf([...history, other])).toEqual([
      { date: "2026-12-25", pending: "both" },
      { date: "2027-01-25", pending: "both" },
    ]);
    expect(pendingOf([...history, ...move("2026-12-25", 50_000, halfWidth)])).toEqual([
      { date: "2027-01-25", pending: "both" },
    ]);
  });

  it("moves no less than the least a flow must move", () => {
    expect(standing(MOVE_DATES.flatMap((date) => move(date, 999)))).toEqual([]);
    expect(standingFlowsOf(MOVE_DATES.flatMap((date) => move(date, 1_000)))).toEqual([
      { date: "2026-12-25", amount: 1_000 },
      { date: "2027-01-25", amount: 1_000 },
    ]);
  });

  it("is expected on its due date, even past, for projectCashFlow to judge by the snapshots", () => {
    expect(
      standingFlowsOf(
        ["2026-09-01", "2026-10-01", "2026-11-02"].flatMap((date) => move(date, 50_000)),
        { today: "2026-12-04" },
      ),
    ).toEqual([
      { date: "2026-12-01", amount: 50_000 },
      { date: "2027-01-01", amount: 50_000 },
    ]);
  });

  it("is not expected from one side alone", () => {
    const moves = MOVE_DATES.flatMap((date) => move(date, 50_000));
    for (const account of ["bank", "savings"]) {
      expect(standing(moves.filter((side) => side.accountExternalId === account))).toEqual([]);
    }
  });

  it("is not expected unless it moved the same amount on its day each of three months", () => {
    for (const history of [
      // Of another amount once.
      [...move("2026-09-25", 50_000), ...move("2026-10-26", 50_000), ...move("2026-11-25", 51_000)],
      // In two of the three months.
      [...move("2026-10-26", 50_000), ...move("2026-11-25", 50_000)],
      // Six days early once.
      [...move("2026-09-25", 50_000), ...move("2026-10-20", 50_000), ...move("2026-11-25", 50_000)],
    ]) {
      expect(standing(history)).toEqual([]);
    }
  });

  it("stops once a month passes without it", () => {
    const history = ["2026-08-25", "2026-09-25", "2026-10-26"].flatMap((date) =>
      move(date, 50_000),
    );

    expect(standing(history)).toEqual([]);
  });
});

const nisa = { externalId: "nisa", type: "securities" } as const;

// A 積立 to securities on its day, September through November.
const plan = (sep: number, oct: number, nov: number) => [
  transfer("2026-09-28", -sep, nisa),
  transfer("2026-10-27", -oct, nisa),
  transfer("2026-11-27", -nov, nisa),
];

it("expects a savings plan to securities at the largest of its latest months", () => {
  expect(flowsOf(plan(30_000, 30_000, 30_000), { to: "2026-12-31" })).toEqual([
    { date: "2026-12-28", amount: -30_000 },
  ]);
  // Raised last month: the new amount leaves from now on.
  expect(flowsOf(plan(30_000, 30_000, 40_000), { to: "2026-12-31" })).toEqual([
    { date: "2026-12-28", amount: -40_000 },
  ]);
  expect(flowsOf(plan(30_000, 40_000, 35_000), { to: "2026-12-31" })).toEqual([
    { date: "2026-12-28", amount: -40_000 },
  ]);
  // Lowered: the forecast keeps the larger amount until the history drops it.
  expect(flowsOf(plan(40_000, 40_000, 30_000), { to: "2026-12-31" })).toEqual([
    { date: "2026-12-28", amount: -40_000 },
  ]);
});

it("expects a savings plan still months after its amount changed", () => {
  const raised = [
    transfer("2026-09-28", -30_000, nisa),
    transfer("2026-10-27", -30_000, nisa),
    transfer("2026-11-27", -40_000, nisa),
    transfer("2026-12-28", -40_000, nisa),
    transfer("2027-01-27", -40_000, nisa),
  ];

  // 2027-02-27 is a Saturday.
  expect(flowsOf(raised, { today: "2027-02-04", to: "2027-03-01" })).toEqual([
    { date: "2027-03-01", amount: -40_000 },
  ]);
});

it("expects no money moved to securities at will", () => {
  // On varying days, or in one of the three months.
  for (const history of [
    [
      transfer("2026-09-03", -30_000, nisa),
      transfer("2026-10-19", -40_000, nisa),
      transfer("2026-11-27", -35_000, nisa),
    ],
    [transfer("2026-11-27", -30_000, nisa)],
  ]) {
    expect(flowsOf(history)).toEqual([]);
  }
});

// A 純金積立 debited by 口座振替, whose other side MoneyForward does not know.
function goldPlan(sep: number, oct: number, nov: number) {
  return [
    transfer("2026-09-28", -sep, null),
    transfer("2026-10-27", -oct, null),
    transfer("2026-11-27", -nov, null),
  ].map((side) => ({ ...side, description: "口座振替 純金積立" }));
}

it("expects a transfer to an account MoneyForward does not know, as a 純金積立", () => {
  expect(flowsOf(goldPlan(10_000, 10_000, 10_000), { to: "2026-12-31" })).toEqual([
    { date: "2026-12-28", amount: -10_000 },
  ]);
  expect(flowsOf(goldPlan(10_000, 12_000, 11_000), { to: "2026-12-31" })).toEqual([
    { date: "2026-12-28", amount: -12_000 },
  ]);
  // An inflow of the same amount at another bank does not make it a move.
  const inflow = row("2026-11-26", 10_000, {
    accountExternalId: "savings",
    categoryMajor: "未分類",
    categoryMinor: "未分類",
    description: "振込 タナカ",
  });
  expect(flowsOf([...goldPlan(10_000, 10_000, 10_000), inflow], { to: "2026-12-31" })).toEqual([
    { date: "2026-12-28", amount: -10_000 },
  ]);
  // An inflow from one is never expected.
  expect(flowsOf(goldPlan(-10_000, -10_000, -10_000), { to: "2026-12-31" })).toEqual([]);
});

function monthly(overrides: Partial<BankTransaction>, amount = -40_000) {
  return ["2026-09-28", "2026-10-27", "2026-11-27"].map((date) => row(date, amount, overrides));
}

it("leaves out card withdrawals, loans and incomes", () => {
  expect(
    expected([
      ...monthly({ isTransfer: true, counterpart: { externalId: "card", type: "card" } }),
      ...monthly({ categoryMajor: "現金・カード", categoryMinor: "カード引き落とし" }),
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

it("expects no refund, however regular, nor an inflow from securities", () => {
  expect(
    flowsOf([
      refund("2026-09-10", 1_200),
      refund("2026-10-09", 1_000),
      refund("2026-11-10", 1_100),
      ...MOVE_DATES.map((date) => transfer(date, 30_000, nisa)),
    ]),
  ).toEqual([]);
});

const interest = (date: string) =>
  row(date, -1_500, { categoryMajor: "その他", categoryMinor: "支払利息", description: "利息" });
const fee = (date: string) =>
  row(date, -990, { categoryMajor: "通信費", categoryMinor: "情報サービス", description: "動画" });

it("expects interest the user pays, but no outflow under the least a flow must move", () => {
  expect(
    flowsOf(
      MOVE_DATES.flatMap((date) => [interest(date), fee(date)]),
      { to: "2026-12-31" },
    ),
  ).toEqual([{ date: "2026-12-25", amount: -1_500 }]);
  // A fee of the least counts.
  expect(
    flowsOf(
      MOVE_DATES.map((date) => ({ ...fee(date), amount: yen(-1_000) })),
      { to: "2026-12-31" },
    ),
  ).toEqual([{ date: "2026-12-25", amount: -1_000 }]);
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

const atm = (date: string, amount: number) =>
  row(date, amount, {
    categoryMajor: "現金・カード",
    categoryMinor: "ATM引き出し",
    description: "ATM",
  });
const roundAmount = (random: () => number) => -10_000 * (1 + Math.floor(random() * 5));
// `count` payments a month in each of `months`, on random days.
function randomRows(
  random: () => number,
  months: string[],
  count: () => number,
  rowOf: (date: string) => BankTransaction,
) {
  return months.flatMap((month) =>
    Array.from({ length: count() }, () => rowOf(randomDay(random, month))),
  );
}

for (const { what, rowsOf } of [
  {
    what: "ATM withdrawals of round amounts, one to three a month",
    rowsOf: (random: () => number) =>
      randomRows(
        random,
        HISTORY,
        () => 1 + Math.floor(random() * 3),
        (date) => atm(date, roundAmount(random)),
      ),
  },
  {
    what: "ATM withdrawals of round amounts, none to two a month",
    rowsOf: (random: () => number) =>
      randomRows(
        random,
        HISTORY,
        () => Math.floor(random() * 3),
        (date) => atm(date, roundAmount(random)),
      ),
  },
  {
    what: "ATM withdrawals of round amounts in two of the three months",
    rowsOf: (random: () => number) => {
      const skipped = HISTORY[Math.floor(random() * 3)];
      return randomRows(
        random,
        HISTORY.filter((month) => month !== skipped),
        () => 1,
        (date) => atm(date, roundAmount(random)),
      );
    },
  },
  {
    what: "debit card purchases, two to seven a month",
    rowsOf: (random: () => number) =>
      randomRows(
        random,
        HISTORY,
        () => 2 + Math.floor(random() * 6),
        (date) =>
          row(date, -(500 + Math.floor(random() * 20_000)), {
            categoryMajor: "食費",
            categoryMinor: "食料品",
            description: "デビット",
          }),
      ),
  },
  {
    what: "inflows, one to three a month",
    rowsOf: (random: () => number) =>
      randomRows(
        random,
        HISTORY,
        () => 1 + Math.floor(random() * 3),
        (date) =>
          row(date, 5_000 + Math.floor(random() * 90_000), {
            categoryMajor: "未分類",
            categoryMinor: "未分類",
            description: "入金",
          }),
      ),
  },
]) {
  it(`expects hardly any series of ${what} on random days`, () => {
    const random = seeded(1);
    const runs = 2000;
    let expectedRuns = 0;
    for (let run = 0; run < runs; run++) {
      if (expected(rowsOf(random)).length > 0) expectedRuns++;
    }

    expect(expectedRuns).toBeLessThanOrEqual(runs / 100);
  }, 120_000);
}

for (const { what, months, due } of [
  {
    what: "every month",
    months: ["2026-08", ...HISTORY],
    due: ["2026-12", "2027-01", "2027-02"],
  },
  {
    what: "every other month, in even months",
    months: ["2026-06", "2026-08", "2026-10"],
    due: ["2026-12", "2027-02"],
  },
  {
    what: "every other month, in odd months",
    months: ["2026-05", "2026-07", "2026-09", "2026-11"],
    due: ["2027-01"],
  },
]) {
  it(`expects a bill paid ${what} that varies by up to a fifth on its due dates, whatever its day`, () => {
    const random = seeded(1);
    const today = day("2026-12-03");
    const to = day("2027-02-28");
    for (let run = 0; run < 300; run++) {
      const dueDay = 1 + Math.floor(random() * 31);
      const usual = 2_000 + Math.floor(random() * 20_000);
      const dueDate = (month: string) =>
        nextWeekday(dayInMonth(v.parse(yearMonthSchema, month), dueDay));
      const history = months.map((month) =>
        row(dueDate(month), -Math.round(usual * (0.8 + 0.4 * random()))),
      );

      // A due date already past is owed today.
      expect(expected(history, { today, to }).map(({ date }) => date)).toEqual(
        due
          .map((month) => (dueDate(month) < today ? today : dueDate(month)))
          .filter((date) => date <= to),
      );
    }
  }, 60_000);
}

it("expects a bill paid every other month only in its due months", () => {
  // A water bill due on the 15th of odd months; 2026-11-15 is a Sunday.
  const bill = [row("2026-07-15", -6_000), row("2026-09-15", -6_000), row("2026-11-16", -6_000)];

  expect(flowsOf(bill, { today: "2026-12-04", to: "2027-02-28" })).toEqual([
    { date: "2027-01-15", amount: -6_000 },
  ]);
  expect(flowsOf(bill, { today: "2027-01-05", to: "2027-02-28" })).toEqual([
    { date: "2027-01-15", amount: -6_000 },
  ]);
});

it("expects a bill monthly once it pays in a month between its every-other-month ones", () => {
  const bill = [
    row("2026-07-15", -6_000),
    row("2026-09-15", -6_000),
    row("2026-10-15", -6_000),
    row("2026-11-16", -6_000),
  ];

  expect(flowsOf(bill)).toEqual([
    { date: "2026-12-15", amount: -6_000 },
    { date: "2027-01-15", amount: -6_000 },
  ]);
});

function phone(date: string) {
  return row(date, -10_000, {
    categoryMajor: "通信費",
    categoryMinor: "携帯電話",
    description: "携帯料金",
  });
}

it("takes a bill paid up to 10 days early or late as paying its due month", () => {
  // Due on the 27th; 2026-09-27 and 2026-12-27 are Sundays.
  const history = [phone("2026-09-28"), phone("2026-10-27"), phone("2026-11-27")];

  // December's was paid 10 days early.
  expect(
    flowsOf([...history, phone("2026-12-18")], { today: "2026-12-26", to: "2027-01-31" }),
  ).toEqual([{ date: "2027-01-27", amount: -10_000 }]);
  // December's debit failed and was taken again 10 days later.
  expect(
    flowsOf([...history, phone("2027-01-07")], { today: "2027-01-08", to: "2027-01-31" }),
  ).toEqual([{ date: "2027-01-27", amount: -10_000 }]);
  // November's was taken again 8 days late: the bill still pays every month.
  expect(
    flowsOf([phone("2026-09-28"), phone("2026-10-27"), phone("2026-12-07"), phone("2026-12-28")], {
      today: "2026-12-29",
      to: "2027-01-31",
    }),
  ).toEqual([{ date: "2027-01-27", amount: -10_000 }]);
});

it("takes an unlinked transfer as paying a due month of its series", () => {
  const history = ["2026-09-03", "2026-10-05", "2026-11-03"].map((date) =>
    transfer(date, -30_000, nisa),
  );
  const range = { today: "2026-12-04", to: "2027-01-31" };

  expect(flowsOf([...history, transfer("2026-12-03", -30_000, null)], range)).toEqual([
    { date: "2027-01-04", amount: -30_000 },
  ]);
  // An amount more than 1.5 times the series' pays nothing, so December's is
  // still owed today.
  expect(flowsOf([...history, transfer("2026-12-03", -50_000, null)], range)).toEqual([
    { date: "2026-12-04", amount: -30_000 },
    { date: "2027-01-04", amount: -30_000 },
  ]);
  // Unlinked transfers of one amount each month form a series of their own.
  expect(
    flowsOf(
      ["2026-09-03", "2026-10-05", "2026-11-03", "2026-12-03"].map((date) =>
        transfer(date, -30_000, null),
      ),
      range,
    ),
  ).toEqual([{ date: "2027-01-04", amount: -30_000 }]);
});

it("lists the flows of every series of a bank by date, then the larger first", () => {
  const sewer = (date: string) => row(date, -1_000, { description: "下水道料金" });
  const mobile = (date: string) =>
    row(date, -4_000, { categoryMinor: "携帯電話", description: "携帯電話料金" });
  const transactions = [
    ...["2026-08-17", "2026-09-15", "2026-10-15", "2026-11-16"].map(sewer),
    row("2026-09-15", -3_000),
    row("2026-10-15", -3_000),
    row("2026-11-16", -3_000),
    mobile("2026-09-10"),
    mobile("2026-10-12"),
    mobile("2026-11-10"),
  ];

  // 2027-01-10 is a Sunday, and October's 10th a Saturday.
  for (const order of [transactions, transactions.toReversed()]) {
    expect(
      expected(order).map(({ description, date, amount }) => ({ description, date, amount })),
    ).toEqual([
      { description: "携帯電話料金", date: "2026-12-10", amount: -4_000 },
      { description: "水道料金", date: "2026-12-15", amount: -3_000 },
      { description: "下水道料金", date: "2026-12-15", amount: -1_000 },
      { description: "携帯電話料金", date: "2027-01-11", amount: -4_000 },
      { description: "水道料金", date: "2027-01-15", amount: -3_000 },
      { description: "下水道料金", date: "2027-01-15", amount: -1_000 },
    ]);
  }
  // A flow due on the last day of the range is in it.
  expect(flowsOf(transactions, { to: "2026-12-15" })).toEqual([
    { date: "2026-12-10", amount: -4_000 },
    { date: "2026-12-15", amount: -3_000 },
    { date: "2026-12-15", amount: -1_000 },
  ]);
});

it("expects nothing from rows of no amount", () => {
  expect(
    flowsOf(["2026-09-10", "2026-10-09", "2026-11-10"].map((date) => refund(date, 0))),
  ).toEqual([]);
});

function premium(date: string, amount: number) {
  return row(date, amount, {
    categoryMajor: "保険",
    categoryMinor: "生命保険",
    description: "保険料",
  });
}

it("owes only the payments of a month not yet made, when a series makes two a month", () => {
  const history = ["2026-09-28", "2026-10-27", "2026-11-27"].flatMap((date) => [
    premium(date, -3_000),
    premium(date, -5_000),
  ]);

  // December's are due Monday the 28th, and one of them has posted.
  expect(
    flowsOf([...history, premium("2026-12-28", -3_000)], {
      today: "2026-12-28",
      to: "2026-12-31",
    }),
  ).toEqual([{ date: "2026-12-28", amount: -5_000 }]);
});

// January's 30,000 transfer, owed by a series of `months` payments.
function januaryOwed(first: string, last: string, months: number) {
  return [
    expect.objectContaining({
      date: "2027-01-04",
      amount: -30_000,
      history: expect.objectContaining({ months, first, last, least: 30_000, most: 30_000 }),
    }),
  ];
}

describe("an unlinked transfer", () => {
  const ideco = { externalId: "ideco", type: "securities" } as const;
  const history = (
    to: typeof nisa | typeof ideco,
    dates = ["2026-09-03", "2026-10-05", "2026-11-03"],
  ) => dates.map((date) => transfer(date, -30_000, to));
  const range = { today: "2026-12-04", to: "2027-01-31" };
  const decemberOwed = [
    { date: "2026-12-04", amount: -30_000 },
    { date: "2027-01-04", amount: -30_000 },
  ];

  it("pays a series of its own account, description and direction only", () => {
    for (const other of [
      { ...transfer("2026-12-03", -30_000, null), accountExternalId: "other" },
      { ...transfer("2026-12-03", -30_000, null), description: "振込 ヤマダ" },
      transfer("2026-12-03", 30_000, null),
    ]) {
      expect(flowsOf([...history(nisa), other], range)).toEqual(decemberOwed);
    }
  });

  it("goes to no known account, unlike a payment of another category or a transfer to a card", () => {
    for (const other of [
      row("2026-12-03", -30_000, { description: "定額自動振替", categoryMinor: "雑費" }),
      transfer("2026-12-03", -30_000, { externalId: "card", type: "card" }),
    ]) {
      expect(flowsOf([...history(nisa), other], range)).toEqual(decemberOwed);
    }
  });

  it("pays a month at up to 1.5 times the series' amount, which the next month then owes", () => {
    expect(flowsOf([...history(nisa), transfer("2026-12-03", -45_000, null)], range)).toEqual([
      { date: "2027-01-04", amount: -45_000 },
    ]);
  });

  it("pays the due month it came up to 10 days before", () => {
    expect(flowsOf([...history(nisa), transfer("2026-11-27", -30_000, null)], range)).toEqual([
      { date: "2027-01-04", amount: -30_000 },
    ]);
  });

  it("pays one due month of one series, once", () => {
    const transactions = [
      ...history(nisa),
      ...history(ideco),
      transfer("2026-12-03", -30_000, null),
    ];

    expect(flowsOf(transactions, range)).toEqual([
      { date: "2026-12-04", amount: -30_000 },
      { date: "2027-01-04", amount: -30_000 },
      { date: "2027-01-04", amount: -30_000 },
    ]);
  });

  it("pays no month that is not due or already paid", () => {
    // Due every other month, so not in December.
    expect(
      expected(
        [
          ...history(nisa, ["2026-07-03", "2026-09-03", "2026-11-03"]),
          transfer("2026-12-03", -30_000, null),
        ],
        range,
      ),
    ).toEqual(januaryOwed("2026-07-03", "2026-11-03", 3));
    // December's was paid on the 3rd.
    expect(
      expected(
        [
          ...history(nisa, ["2026-09-03", "2026-10-05", "2026-11-03", "2026-12-03"]),
          transfer("2026-12-04", -30_000, null),
        ],
        range,
      ),
    ).toEqual(januaryOwed("2026-09-03", "2026-12-03", 4));
  });
});

it("reads back far enough for a bill due every other month, paid up to 10 days early", () => {
  // The seven months before December reach back to May, less 10 days.
  expect(periodicHistoryStart(day("2026-12-03"))).toBe("2026-04-21");
});
