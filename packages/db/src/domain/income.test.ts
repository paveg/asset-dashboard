import { expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yenSchema } from "../types.ts";
import { expectedIncomes } from "./income.ts";
import type { BankTransaction } from "./monthly-series.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const yen = (amount: number) => v.parse(yenSchema, amount);

function income(date: string, overrides: Partial<BankTransaction> = {}): BankTransaction {
  return {
    accountExternalId: "bank",
    date: day(date),
    amount: yen(300_000),
    categoryMajor: "収入",
    categoryMinor: "給与",
    description: "給与 テスト商事",
    isTransfer: false,
    ...overrides,
  };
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
