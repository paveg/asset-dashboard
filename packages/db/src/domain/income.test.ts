import { expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, yenSchema } from "../types.ts";
import { addDays, addMonths, dayInMonth, nextWeekday, previousWeekday } from "./calendar.ts";
import { expectedIncomes as mainExpectedIncomes } from "./fixtures/income-main.ts";
import { expectedIncomes } from "./income.ts";
import type { BankTransaction } from "./monthly-series.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const yen = (amount: number) => v.parse(yenSchema, amount);

// externalId names the date and amount unless overridden.
function income(date: string, overrides: Partial<BankTransaction> = {}): BankTransaction {
  const row = {
    accountExternalId: "bank",
    date: day(date),
    amount: yen(300_000),
    categoryMajor: "収入",
    categoryMinor: "給与",
    description: "給与 テスト商事",
    isTransfer: false,
    counterpart: null,
    ...overrides,
  };
  return { externalId: `${row.date} ${row.amount}`, ...row };
}

function expected(
  transactions: BankTransaction[],
  { today = "2026-12-03", to = "2027-01-31" }: { today?: string; to?: string } = {},
) {
  return expectedIncomes({ today: day(today), to: day(to), transactions });
}

function datesOf(transactions: BankTransaction[], range?: { today?: string; to?: string }) {
  return expected(transactions, range).map(({ date }) => date);
}

// Today is Thursday 2026-12-03, so September through November decide which
// series pay monthly.
it("expects a salary on the 25th, moved to the Friday before a weekend", () => {
  // 2026-10-25 and 2027-04-25 are Sundays.
  expect(
    datesOf([income("2026-09-25"), income("2026-10-23"), income("2026-11-25")], {
      to: "2027-04-30",
    }),
  ).toEqual(["2026-12-25", "2027-01-25", "2027-02-25", "2027-03-25", "2027-04-23"]);
});

it("expects a month-end salary on the last weekday of each month", () => {
  // 2026-10-31 is a Saturday and 2027-01-31 a Sunday.
  const salary = {
    accountExternalId: "bank",
    description: "給与 テスト商事",
    categoryMinor: "給与",
    amount: 300_000,
    history: {
      months: 3,
      first: "2026-09-30",
      last: "2026-11-30",
      least: 300_000,
      most: 300_000,
      payments: ["2026-09-30 300000", "2026-10-30 300000", "2026-11-30 300000"],
    },
  };

  expect(expected([income("2026-09-30"), income("2026-10-30"), income("2026-11-30")])).toEqual([
    { ...salary, date: "2026-12-31" },
    { ...salary, date: "2027-01-29" },
  ]);
});

it("moves a series' payday to whichever side of a weekend its history took", () => {
  // October's came on Monday the 26th, after the weekend.
  expect(
    datesOf([income("2026-09-25"), income("2026-10-26"), income("2026-11-25")], {
      to: "2027-04-30",
    }).at(-1),
  ).toBe("2027-04-26");
  // No payday fell on a weekend, so the salary moves before one.
  expect(datesOf([income("2026-09-25"), income("2026-11-25")], { to: "2027-04-30" }).at(-1)).toBe(
    "2027-04-23",
  );
});

it("expects next month's payday that a weekend moved into the range", () => {
  // Due on the 1st. 2026-11-01 is a Sunday, so November's came on 10/30, and
  // 2027-05-01 is a Saturday.
  expect(
    datesOf([income("2026-09-01"), income("2026-10-01"), income("2026-10-30")], {
      to: "2027-04-30",
    }),
  ).toEqual(["2027-01-01", "2027-02-01", "2027-03-01", "2027-04-01", "2027-04-30"]);
});

it("counts a payday that a weekend moved into the month before the history", () => {
  // Today is 2026-11-03, so August through October decide. 2026-08-01 is a
  // Saturday, so August's salary came on 07-31.
  expect(
    datesOf([income("2026-07-31"), income("2026-10-01")], {
      today: "2026-11-03",
      to: "2026-12-31",
    }),
  ).toEqual(["2026-12-01"]);
});

it("expects a salary whose amount swings by more than its steadiness allows, at its least", () => {
  // Paid on the 15th, moved to Friday 11-13 before a weekend.
  const history = [
    income("2026-09-15", { amount: yen(200_000) }),
    income("2026-10-15", { amount: yen(496_000) }),
    income("2026-11-13", { amount: yen(310_000) }),
  ];

  expect(expected(history).map(({ date, amount }) => ({ date, amount }))).toEqual([
    { date: "2026-12-15", amount: 200_000 },
    { date: "2027-01-15", amount: 200_000 },
  ]);
});

it("does not expect another income whose amount swings like that", () => {
  const history = [
    income("2026-09-15", { amount: yen(200_000), categoryMinor: "事業・副業" }),
    income("2026-10-15", { amount: yen(496_000), categoryMinor: "事業・副業" }),
    income("2026-11-13", { amount: yen(310_000), categoryMinor: "事業・副業" }),
  ];

  expect(expected(history)).toEqual([]);
});

it("expects the least of the latest three months", () => {
  const history = [
    income("2026-09-25", { amount: yen(280_000) }),
    income("2026-10-23", { amount: yen(290_000) }),
    income("2026-11-25", { amount: yen(310_000) }),
    income("2026-12-25", { amount: yen(330_000) }),
  ];

  expect(
    expected(history, { today: "2026-12-26" }).map(({ date, amount }) => ({ date, amount })),
  ).toEqual([{ date: "2027-01-25", amount: 290_000 }]);
});

it("expects today's salary until it posts", () => {
  const history = [income("2026-09-25"), income("2026-10-23"), income("2026-11-25")];
  const onPayday = { today: "2026-12-25", to: "2026-12-31" };

  expect(datesOf(history, onPayday)).toEqual(["2026-12-25"]);
  expect(datesOf([...history, income("2026-12-25")], onPayday)).toEqual([]);
});

it("does not expect a salary that missed its payday", () => {
  // Unlike a loan repayment, an income that has not come is not assumed.
  expect(
    datesOf([income("2026-09-25"), income("2026-10-23"), income("2026-11-25")], {
      today: "2026-12-28",
    }),
  ).toEqual(["2027-01-25"]);
});

function monthly(overrides: Partial<BankTransaction>) {
  return [income("2026-10-23", overrides), income("2026-11-25", overrides)];
}

it("ignores transfers, outflows, one-off and unknown inflows, and other categories", () => {
  expect(
    expected([
      ...monthly({ isTransfer: true }),
      ...monthly({ amount: yen(-300_000) }),
      ...monthly({ categoryMinor: "一時所得" }),
      ...monthly({ categoryMinor: "不明な入金" }),
      ...monthly({ categoryMinor: null }),
      ...monthly({ categoryMajor: "未分類" }),
      income("2026-11-10", { description: "臨時収入" }),
    ]),
  ).toEqual([]);
});

it("does not take a transfer in the income category as an income", () => {
  expect(
    expected(
      ["2026-09-25", "2026-10-23", "2026-11-25"].map((date) => income(date, { isTransfer: true })),
    ),
  ).toEqual([]);
});

it("does not take money the user moved from another of their banks as an income", () => {
  const moved = ["2026-09-25", "2026-10-23", "2026-11-25"].map((date) =>
    income(date, { categoryMinor: "その他入金", description: "振込1 ヤマダハナコ" }),
  );
  // The bank it left lists each the day before, as no transfer.
  const left = moved.map((row) => ({
    ...row,
    accountExternalId: "other",
    date: addDays(row.date, -1),
    amount: yen(-row.amount),
    categoryMajor: "未分類",
    categoryMinor: "未分類",
    description: "振込 ヤマダハナコ",
  }));

  expect(datesOf([...moved, ...left])).toEqual([]);
  expect(datesOf(moved)).toEqual(["2026-12-25", "2027-01-25"]);
});

const quarter = (overrides: Partial<BankTransaction>) =>
  ["2026-09-25", "2026-10-23", "2026-11-25"].map((date) => income(date, overrides));

it("expects a salary, but no interest nor an income under the least a flow must move", () => {
  const transactions = [
    ...quarter({}),
    ...quarter({ amount: yen(120), categoryMinor: "受取利息", description: "利息" }),
    ...quarter({ amount: yen(120), categoryMinor: "その他入金", description: "普通預金利子" }),
    ...quarter({ amount: yen(999), categoryMinor: "その他入金", description: "ポイント還元" }),
  ];

  expect(expected(transactions).map(({ date, amount }) => ({ date, amount }))).toEqual([
    { date: "2026-12-25", amount: 300_000 },
    { date: "2027-01-25", amount: 300_000 },
  ]);
});

it("lists the incomes of every series by date", () => {
  // 2026-10-10 and 2027-01-10 are a Saturday and a Sunday.
  const side = { description: "副業", amount: yen(50_000) };

  expect(
    expected([
      income("2026-09-25"),
      income("2026-10-23"),
      income("2026-11-25"),
      income("2026-09-10", side),
      income("2026-10-09", side),
      income("2026-11-10", side),
    ]).map(({ date, amount }) => ({ date, amount })),
  ).toEqual([
    { date: "2026-12-10", amount: 50_000 },
    { date: "2026-12-25", amount: 300_000 },
    { date: "2027-01-08", amount: 50_000 },
    { date: "2027-01-25", amount: 300_000 },
  ]);
});

it("expects each of two salaries that share an account, description and category", () => {
  const large = { amount: yen(300_000) };
  const small = { amount: yen(50_000) };

  // November's smaller salary has not posted. December's payday comes later.
  expect(
    expected(
      [
        income("2026-09-25", large),
        income("2026-09-25", small),
        income("2026-10-23", large),
        income("2026-10-23", small),
        income("2026-11-25", large),
      ],
      { to: "2026-12-31" },
    ).map(({ date, amount }) => ({ date, amount })),
  ).toEqual([
    { date: "2026-12-25", amount: 50_000 },
    { date: "2026-12-25", amount: 300_000 },
  ]);
});

it("expects no second income from a month that paid a bonus with the salary", () => {
  expect(
    expected(
      [
        income("2026-09-25"),
        income("2026-10-23"),
        income("2026-11-25"),
        income("2026-11-25", { amount: yen(600_000) }),
      ],
      { to: "2026-12-31" },
    ).map(({ date, amount }) => ({ date, amount })),
  ).toEqual([{ date: "2026-12-25", amount: 300_000 }]);
});

it("still expects a salary whose bonus came on another day", () => {
  // Today is 2027-01-05, so October through December decide.
  expect(
    datesOf(
      [
        income("2026-10-23"),
        income("2026-11-25"),
        income("2026-12-10", { amount: yen(600_000) }),
        income("2026-12-25"),
      ],
      { today: "2027-01-05" },
    ),
  ).toEqual(["2027-01-25"]);
});

function partner(date: string, amount: number) {
  return income(date, {
    amount: yen(amount),
    categoryMinor: "パートナー精算",
    description: "振込 パートナー",
  });
}

it("does not expect inflows that come several times a month on varying days", () => {
  // Each history is "month-day:amount" for September through November.
  const histories = [
    "09-03:42000 09-14:18500 09-27:63000 10-06:25000 10-19:51200 11-02:37800 11-11:12000 11-25:80000",
    "09-04:12000 09-17:8500 09-28:30000 10-06:4200 10-15:15000 10-27:9800 11-02:22000 11-12:6300 11-24:11000",
    "09-04:12000 09-18:30000 09-29:8000 10-09:25000 10-21:6000 11-02:15000 11-19:40000 11-27:9000",
    "09-02:5000 09-05:7000 09-11:3000 09-20:20000 09-26:4000 10-03:6000 10-09:2500 10-14:9000 10-21:4400 10-30:8000 11-01:3300 11-07:12000 11-13:5500 11-18:7700 11-29:2000",
  ];
  const salary = [income("2026-09-11"), income("2026-10-13"), income("2026-11-13")];

  for (const history of histories) {
    const inflows = history.split(" ").map((entry) => {
      const [date, amount] = entry.split(":");
      return partner(`2026-${date}`, Number(amount));
    });
    expect(datesOf([...salary, ...inflows])).toEqual(["2026-12-11", "2027-01-13"]);
  }
});

it("does not expect inflows that come once to three times a month in varying amounts", () => {
  // Some of each history come on one day of the month, but not in about the
  // same amount, or not in each month.
  const histories = [
    "09-08:32000 10-13:45000 10-28:7500 11-12:12800",
    "09-14:21000 10-14:33000 10-29:8000 11-16:27000",
    "09-20:30000 10-09:26000 11-09:22000",
  ];
  const salary = [income("2026-09-11"), income("2026-10-13"), income("2026-11-13")];

  for (const history of histories) {
    const inflows = history.split(" ").map((entry) => {
      const [date, amount] = entry.split(":");
      return partner(`2026-${date}`, Number(amount));
    });
    expect(datesOf([...salary, ...inflows])).toEqual(["2026-12-11", "2027-01-13"]);
  }
});

it("expects a salary that varies by a fifth around its usual amount", () => {
  expect(
    expected([
      income("2026-09-25", { amount: yen(240_000) }),
      income("2026-10-23", { amount: yen(360_000) }),
      income("2026-11-25", { amount: yen(300_000) }),
    ]).map(({ date, amount }) => ({ date, amount })),
  ).toEqual([
    { date: "2026-12-25", amount: 240_000 },
    { date: "2027-01-25", amount: 240_000 },
  ]);
});

it("expects a salary raised within the last three months", () => {
  expect(
    expected([
      income("2026-09-25"),
      income("2026-10-23"),
      income("2026-11-25", { amount: yen(360_000) }),
    ]).map(({ amount }) => amount),
  ).toEqual([300_000, 300_000]);
});

it("expects a salary whose bonus came a few days before payday", () => {
  // The bonus on Monday 11-23 is within November's payday.
  expect(
    datesOf([
      income("2026-09-25"),
      income("2026-10-23"),
      income("2026-11-23", { amount: yen(600_000) }),
      income("2026-11-25"),
    ]),
  ).toEqual(["2026-12-25", "2027-01-25"]);
});

// A linear congruential generator, so every run draws the same histories.
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

for (const { perMonth, least, choices } of [
  { perMonth: "one to three", least: 1, choices: 3 },
  { perMonth: "two to five", least: 2, choices: 4 },
]) {
  it(`expects hardly any series of ${perMonth} inflows a month on random days`, () => {
    const random = seeded(1);
    const runs = 2000;
    let expectedRuns = 0;
    for (let run = 0; run < runs; run++) {
      const inflows = ["2026-09", "2026-10", "2026-11"].flatMap((month) =>
        Array.from({ length: least + Math.floor(random() * choices) }, () => {
          const date = `${month}-${String(1 + Math.floor(random() * 30)).padStart(2, "0")}`;
          return partner(date, 5_000 + Math.floor(random() * 90_000));
        }),
      );
      if (expected(inflows).length > 0) expectedRuns++;
    }

    expect(expectedRuns).toBeLessThanOrEqual(runs / 100);
  }, 120_000);
}

it("expects every salary that varies by up to a fifth, whatever its payday", () => {
  const random = seeded(1);
  for (let run = 0; run < 300; run++) {
    const payday = 1 + Math.floor(random() * 31);
    const usual = 200_000 + Math.floor(random() * 400_000);
    const history = ["2026-09", "2026-10", "2026-11"].map((month) =>
      income(previousWeekday(dayInMonth(v.parse(yearMonthSchema, month), payday)), {
        amount: yen(Math.round(usual * (0.8 + 0.4 * random()))),
      }),
    );

    expect(expected(history)).not.toEqual([]);
  }
}, 60_000);

it("counts a salary paid up to 10 days early as its payday's", () => {
  // Due on the 13th. 2026-12-13 is a Sunday, so December's payday is the
  // 11th, and December's salary came a week early on the 4th.
  const history = [income("2026-09-11"), income("2026-10-13"), income("2026-11-13")];

  expect(datesOf([...history, income("2026-12-04")], { today: "2026-12-07" })).toEqual([
    "2027-01-13",
  ]);
  expect(
    datesOf(
      [income("2026-09-25"), income("2026-10-23"), income("2026-11-25"), income("2026-12-18")],
      {
        today: "2026-12-19",
        to: "2026-12-31",
      },
    ),
  ).toEqual([]);
});

it("counts January's salary paid before the year-end holidays as January's", () => {
  // Due on the 5th. 2026-09-05 and 2026-12-05 are Saturdays.
  const history = [income("2026-09-04"), income("2026-10-05"), income("2026-11-05")];
  const range = { today: "2026-12-29", to: "2027-02-28" };

  expect(datesOf([...history, income("2026-12-04")], range)).toEqual(["2027-01-05", "2027-02-05"]);
  expect(datesOf([...history, income("2026-12-04"), income("2026-12-28")], range)).toEqual([
    "2027-02-05",
  ]);
});

it("counts May's salary paid before Golden Week as May's", () => {
  // Due on the 5th, a holiday. 2027-06-05 is a Saturday.
  const history = [income("2027-02-05"), income("2027-03-05"), income("2027-04-05")];

  expect(
    datesOf([...history, income("2027-04-30")], { today: "2027-05-01", to: "2027-06-30" }),
  ).toEqual(["2027-06-04"]);
});

it("does not take last month's salary as an advance on this month's", () => {
  // Due on the 5th. Today is within 10 days of December's payday, the 4th.
  expect(
    datesOf([income("2026-09-04"), income("2026-10-05"), income("2026-11-05")], {
      today: "2026-11-26",
      to: "2026-12-31",
    }),
  ).toEqual(["2026-12-04"]);
});

it("does not expect an income that missed last month's payday", () => {
  expect(datesOf([income("2026-09-25"), income("2026-10-23")])).toEqual([]);
  expect(datesOf([income("2026-09-11"), income("2026-10-13")], { today: "2026-12-20" })).toEqual(
    [],
  );
  // November's was missed, but December's came.
  expect(
    datesOf([income("2026-09-25"), income("2026-10-23"), income("2026-12-25")], {
      today: "2026-12-28",
    }),
  ).toEqual(["2027-01-25"]);
});

it("expects what main expected before the income gates moved onto monthly-series.ts", () => {
  // A 給与 no longer has to pay steadily, which main required, so these
  // incomes take another category of income to compare like with like.
  const other = { categoryMinor: "事業・副業" };
  const random = seeded(11);
  const differing: string[] = [];
  for (let run = 0; run < 3000; run++) {
    const today = addDays(day("2026-12-01"), Math.floor(random() * 31));
    const payday = 1 + Math.floor(random() * 31);
    const shift = random() < 0.5 ? previousWeekday : nextWeekday;
    const salaries = [300_000, 50_000].slice(0, 1 + Math.floor(random() * 2));
    const transactions: BankTransaction[] = [];
    for (const month of ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]) {
      for (const usual of salaries) {
        if (random() < 0.2) continue;
        const due = shift(dayInMonth(v.parse(yearMonthSchema, month), payday));
        const date = addDays(due, random() < 0.2 ? Math.floor(random() * 15) - 10 : 0);
        if (date > today) continue;
        transactions.push(
          income(date, { ...other, amount: yen(Math.round(usual * (0.7 + 0.6 * random()))) }),
        );
      }
      if (random() < 0.3) {
        const date = addDays(day(`${month}-01`), Math.floor(random() * 28));
        if (date <= today) transactions.push(income(date, { ...other, amount: yen(600_000) }));
      }
      // Another bank's spending, of which none is the user's own move.
      for (let i = Math.floor(random() * 6); i > 0; i--) {
        const date = addDays(day(`${month}-01`), Math.floor(random() * 28));
        if (date > today) continue;
        transactions.push({
          ...income(date, { amount: yen(-(500 + Math.floor(random() * 400_000))) }),
          accountExternalId: "other",
          categoryMajor: "未分類",
          categoryMinor: "未分類",
          description: "振込 オオヤ",
        });
      }
    }
    const args = { today, to: day("2027-01-31"), transactions };
    const main = JSON.stringify(mainExpectedIncomes(args));
    // main had no history.
    const incomes = JSON.stringify(expectedIncomes(args), (key, value: unknown) =>
      key === "history" ? undefined : value,
    );
    if (incomes !== main) differing.push(today);
  }

  expect(differing).toEqual([]);
}, 60_000);

// A salary paid on the 15th, moved to the Friday before a weekend, each month
// from `first` through `last`, at amountOf(month).
function monthlyPay(first: string, last: string, amountOf: (month: string) => number) {
  const rows: BankTransaction[] = [];
  for (let month = v.parse(yearMonthSchema, first); month <= last; month = addMonths(month, 1)) {
    rows.push(income(previousWeekday(dayInMonth(month, 15)), { amount: yen(amountOf(month)) }));
  }
  return rows;
}

// monthlyPay with a bonus of `bonus` on the 19th of February and August.
function salaryMonths(
  first: string,
  last: string,
  amountOf: (month: string) => number,
  bonus = 120_000,
) {
  const bonuses: BankTransaction[] = [];
  for (let month = v.parse(yearMonthSchema, first); month <= last; month = addMonths(month, 1)) {
    if (month.endsWith("-02") || month.endsWith("-08")) {
      bonuses.push(income(previousWeekday(dayInMonth(month, 19)), { amount: yen(bonus) }));
    }
  }
  return [...monthlyPay(first, last, amountOf), ...bonuses];
}

// 300,000 through 2025, 306,000 in 2026 and 312,000 in 2027, 1,000 more in
// January, April, July and October, and 130,000 every November, as when the
// tax on vested stock comes out of November's pay.
function yearlyDip(month: string): number {
  if (month.endsWith("-11")) return 130_000;
  const base = month.startsWith("2027") ? 312_000 : month.startsWith("2026") ? 306_000 : 300_000;
  return base + (["01", "04", "07", "10"].includes(month.slice(5)) ? 1_000 : 0);
}

function yearlyDipBut(pay: Record<string, number>) {
  return (month: string) => pay[month] ?? yearlyDip(month);
}

function paid(incomes: ReturnType<typeof expected>) {
  return incomes.map(({ date, amount, dips }) => ({ date, amount, ...(dips && { dips }) }));
}

it("expects a salary after the month it dips in every year at its usual amount", () => {
  const history = salaryMonths("2024-12", "2026-11", yearlyDip);

  const incomes = expected(history, { today: "2026-12-05", to: "2027-03-31" });

  // The least of August through October, not November's 130,000, and no
  // bonus.
  expect(paid(incomes)).toEqual([
    { date: "2026-12-15", amount: 306_000 },
    { date: "2027-01-15", amount: 306_000 },
    { date: "2027-02-15", amount: 306_000 },
    { date: "2027-03-15", amount: 306_000 },
  ]);
  expect(incomes[0]?.history).toEqual({
    months: 3,
    first: "2026-08-14",
    last: "2026-10-15",
    least: 306_000,
    most: 307_000,
    payments: ["2026-08-14 306000", "2026-09-15 306000", "2026-10-15 307000"],
  });
});

it("expects a salary in the month it dips in every year at its dip", () => {
  const history = salaryMonths("2025-10", "2027-10", yearlyDip);

  // November 2027 is at most what November paid, though the pay rose since.
  expect(paid(expected(history, { today: "2027-10-20", to: "2027-12-31" }))).toEqual([
    {
      date: "2027-11-15",
      amount: 130_000,
      dips: [
        { month: "2025-11", amount: 130_000 },
        { month: "2026-11", amount: 130_000 },
      ],
    },
    { date: "2027-12-15", amount: 312_000 },
  ]);
});

it("expects a salary that dips every year after a pay cut at the dip scaled down", () => {
  const cut = { "2027-08": 250_000, "2027-09": 250_000, "2027-10": 250_000 };
  const history = salaryMonths("2025-10", "2027-10", yearlyDipBut(cut));

  // The 25 months from October 2025 pay 306,000 at the median, and November
  // paid 130,000 of it. November 2027 is the least of August through
  // October, 250,000, scaled the same.
  expect(paid(expected(history, { today: "2027-10-20", to: "2027-12-31" }))).toEqual([
    {
      date: "2027-11-15",
      amount: Math.floor((250_000 * 130_000) / 306_000),
      dips: [
        { month: "2025-11", amount: 130_000 },
        { month: "2026-11", amount: 130_000 },
      ],
    },
    { date: "2027-12-15", amount: 250_000 },
  ]);
});

it("counts a month whose salary came with a second deposit", () => {
  const usual = [
    { date: "2026-12-15", amount: 306_000 },
    { date: "2027-01-15", amount: 306_000 },
  ];
  // A 5,000 adjustment with November 2025's pay.
  const adjusted = [
    ...salaryMonths("2024-12", "2026-11", yearlyDip),
    income("2025-11-14", { amount: yen(5_000) }),
  ];
  // February 2027 paid 250,000, and the 600,000 bonus on its 19th falls on
  // the due date of a salary due on the 15th or after.
  const lowFebruary = salaryMonths(
    "2025-01",
    "2027-03",
    yearlyDipBut({ "2027-02": 250_000 }),
    600_000,
  );
  // Cut to 400,000 from August 2026, and a 1,000,000 bonus a week before
  // August's pay.
  const cut = [
    ...monthlyPay("2024-09", "2026-08", (month) =>
      month.endsWith("-11") ? 215_000 : month >= "2026-08" ? 400_000 : 500_000,
    ),
    income("2026-08-07", { amount: yen(1_000_000) }),
  ];

  expect(paid(expected(adjusted, { today: "2026-12-05", to: "2027-01-31" }))).toEqual(usual);
  expect(paid(expected(lowFebruary, { today: "2027-03-20", to: "2027-05-31" }))).toEqual([
    { date: "2027-04-15", amount: 250_000 },
    { date: "2027-05-17", amount: 250_000 },
  ]);
  expect(paid(expected(cut, { today: "2026-09-05", to: "2026-10-31" }))).toEqual([
    { date: "2026-09-15", amount: 400_000 },
    { date: "2026-10-15", amount: 400_000 },
  ]);
});

it("expects a salary that paid half its median in the same month twice at its least", () => {
  // 400,000, 380,000 every July and 200,000 every October: half the median,
  // not under it.
  const history = monthlyPay("2024-11", "2026-10", (month) =>
    month.endsWith("-10") ? 200_000 : month.endsWith("-07") ? 380_000 : 400_000,
  );

  expect(paid(expected(history, { today: "2026-11-05", to: "2027-01-31" }))).toEqual([
    { date: "2026-11-13", amount: 200_000 },
    { date: "2026-12-15", amount: 200_000 },
    { date: "2027-01-15", amount: 200_000 },
  ]);
});

it("expects a salary at a dip it paid in one year only", () => {
  const range = { today: "2026-12-05", to: "2026-12-31" };
  const december = [{ date: "2026-12-15", amount: 130_000 }];
  // November dipped in 2026 only.
  const once = salaryMonths("2024-12", "2026-11", yearlyDipBut({ "2025-11": 300_000 }));
  // November dips every year, but October dipped in 2026 only.
  const october = salaryMonths("2024-12", "2026-11", yearlyDipBut({ "2026-10": 130_000 }));
  // November dips every year, but May 2025 paid less than November 2025.
  const may = salaryMonths("2024-12", "2026-11", yearlyDipBut({ "2025-05": 100_000 }));

  expect(paid(expected(once, range))).toEqual(december);
  expect(paid(expected(october, range))).toEqual(december);
  expect(paid(expected(may, range))).toEqual(december);
});

it("expects a salary with less than 13 months of history at its least", () => {
  const history = salaryMonths("2025-12", "2026-11", yearlyDip);

  expect(paid(expected(history, { today: "2026-12-05", to: "2027-01-31" }))).toEqual([
    { date: "2026-12-15", amount: 130_000 },
    { date: "2027-01-15", amount: 130_000 },
  ]);
});

it("expects another income that dips every year at its least", () => {
  // November pays under 70% of the usual, yet steadily enough.
  const history = salaryMonths("2024-12", "2026-11", (month) =>
    month.endsWith("-11") ? 207_000 : 300_000,
  ).map((row) => ({ ...row, categoryMinor: "事業・副業" }));

  expect(paid(expected(history, { today: "2026-12-05", to: "2027-01-31" }))).toEqual([
    { date: "2026-12-15", amount: 207_000 },
    { date: "2027-01-15", amount: 207_000 },
  ]);
});

it("expects a salary that never dips from its latest months only", () => {
  const random = seeded(5);
  for (let run = 0; run < 300; run++) {
    const today = addDays(day("2026-12-01"), Math.floor(random() * 31));
    const payday = 1 + Math.floor(random() * 31);
    const usual = 200_000 + Math.floor(random() * 400_000);
    const history: BankTransaction[] = [];
    for (let month = v.parse(yearMonthSchema, "2024-11"); month <= "2026-12";) {
      const date = previousWeekday(dayInMonth(month, payday));
      if (date <= today && random() >= 0.1) {
        history.push(income(date, { amount: yen(Math.round(usual * (0.8 + 0.4 * random()))) }));
      }
      month = addMonths(month, 1);
    }
    const range = { today, to: "2027-02-28" };

    expect(expected(history, range)).toEqual(
      expected(
        history.filter(({ date }) => date >= "2026-08-01"),
        range,
      ),
    );
  }
}, 60_000);

// Three kinds of salary: one whose months swing up to 2.5 times one another,
// one that swings 20% with a one-off dip in about 1 month of 20, and one
// that pays up to 10% over its usual amount and 38% to 48% of it every
// November. Only the last dips in the same month every year, though two
// one-off dips may land on the same month by chance.
it("never expects a salary above the least of its latest months outside its yearly dips", () => {
  const random = seeded(11);
  const range = { today: "2026-12-05", to: "2027-12-31" };
  const unlike: { run: number; amount: number; most: number }[] = [];
  const changed: number[] = [];
  const dipped: number[] = [];
  const yearly: number[] = [];
  for (let run = 0; run < 300; run++) {
    const kind = run % 3;
    const usual = 200_000 + random() * 300_000;
    const amountOf = (month: string) => {
      if (kind === 0) return 200_000 + random() * 300_000;
      if (kind === 2)
        return usual * (month.endsWith("-11") ? 0.38 + 0.1 * random() : 1 + 0.1 * random());
      return usual * (0.8 + 0.4 * random()) * (random() < 0.05 ? 0.3 + 0.4 * random() : 1);
    };
    const pay = new Map<string, number>();
    const history = salaryMonths("2024-12", "2026-11", (month) => {
      pay.set(month, Math.round(amountOf(month)));
      return pay.get(month) ?? 0;
    });

    const incomes = expected(history, range);

    const dipMonths = new Set(
      incomes.flatMap(({ dips }) => dips?.map(({ month }) => month.slice(5)) ?? []),
    );
    const latestOnly = expected(
      history.filter(({ date }) => date >= "2026-08-01"),
      range,
    );
    if (dipMonths.size === 0 && JSON.stringify(incomes) !== JSON.stringify(latestOnly)) {
      changed.push(run);
    }
    if (dipMonths.size > 0 && kind === 0) dipped.push(run);
    if (kind === 2 && !dipMonths.has("11")) yearly.push(run);
    const latest = [...pay]
      .filter(([month]) => !dipMonths.has(month.slice(5)))
      .slice(-3)
      .map(([, amount]) => amount);
    for (const { amount, dips } of incomes) {
      const most = Math.min(...(dips?.map((dip) => dip.amount) ?? latest));
      if (amount > most) unlike.push({ run, amount, most });
    }
  }

  expect({ unlike, changed, dipped, yearly }).toEqual({
    unlike: [],
    changed: [],
    dipped: [],
    yearly: [],
  });
}, 60_000);
