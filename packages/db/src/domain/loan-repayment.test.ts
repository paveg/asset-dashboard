import { expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yenSchema } from "../types.ts";
import { expectedLoanRepayments } from "./loan-repayment.ts";
import type { BankTransaction } from "./monthly-series.ts";

const day = (date: string) => v.parse(isoDateSchema, date);

function payment(date: string, overrides: Partial<BankTransaction> = {}): BankTransaction {
  return {
    accountExternalId: "bank",
    date: day(date),
    amount: v.parse(yenSchema, -38_500),
    categoryMajor: "自動車",
    categoryMinor: "自動車ローン",
    description: "ローン",
    isTransfer: false,
    ...overrides,
  };
}

// Today is Thursday 2026-12-03, so September through November decide which
// series repay monthly.
function expected(transactions: BankTransaction[], to = "2027-01-31") {
  return expectedLoanRepayments({ today: day("2026-12-03"), to: day(to), transactions });
}

function datesOf(transactions: BankTransaction[], to?: string) {
  return expected(transactions, to).map(({ date }) => date);
}

it("repeats the latest payment on the series' day each month, moved past a weekend", () => {
  // 11/23 was a public holiday, so November's payment came on the 24th.
  // 2027-01-23 is a Saturday.
  const repayment = {
    accountExternalId: "bank",
    description: "ローン",
    categoryMinor: "自動車ローン",
    amount: 38_500,
    lastPaymentDate: "2026-11-24",
  };

  expect(
    expected([
      payment("2026-10-23", { amount: v.parse(yenSchema, -40_000) }),
      payment("2026-11-24"),
    ]),
  ).toEqual([
    { ...repayment, date: "2026-12-23" },
    { ...repayment, date: "2027-01-25" },
  ]);
});

it("expects a series that paid in two of the three months before this one", () => {
  const december = "2026-12-31";

  expect(datesOf([payment("2026-09-23"), payment("2026-11-24")], december)).toEqual(["2026-12-23"]);
  expect(datesOf([payment("2026-08-24"), payment("2026-11-24")], december)).toEqual([]);
  expect(datesOf([payment("2026-11-24")], december)).toEqual([]);
});

it("expects nothing more in a month the series already paid in", () => {
  expect(datesOf([payment("2026-10-01"), payment("2026-11-02"), payment("2026-12-01")])).toEqual([
    "2027-01-01",
  ]);
});

it("moves a payment past its day but not yet paid this month to today", () => {
  // 2026-11-01 was a Sunday, so the series' day is the 1st.
  expect(datesOf([payment("2026-10-01"), payment("2026-11-02")])).toEqual([
    "2026-12-03",
    "2027-01-01",
  ]);
});

function monthly(overrides: Partial<BankTransaction>) {
  return [payment("2026-10-23", overrides), payment("2026-11-24", overrides)];
}

it("ignores transfers, inflows and categories that are not loans", () => {
  expect(
    expected([
      ...monthly({ isTransfer: true }),
      ...monthly({ amount: v.parse(yenSchema, 38_500) }),
      ...monthly({ categoryMinor: "駐車場" }),
      ...monthly({ categoryMinor: null }),
    ]),
  ).toEqual([]);
});

it("expects each account, description and category as its own series", () => {
  expect(
    expected(
      [
        payment("2026-10-23"),
        payment("2026-11-24"),
        payment("2026-10-27", { description: "住宅", categoryMinor: "住宅ローン" }),
        payment("2026-11-27", { description: "住宅", categoryMinor: "住宅ローン" }),
        payment("2026-10-15", { accountExternalId: "savings" }),
        payment("2026-11-16", { accountExternalId: "savings" }),
      ],
      "2026-12-31",
    ).map(({ accountExternalId, description, date }) => ({ accountExternalId, description, date })),
  ).toEqual([
    { accountExternalId: "savings", description: "ローン", date: "2026-12-15" },
    { accountExternalId: "bank", description: "ローン", date: "2026-12-23" },
    { accountExternalId: "bank", description: "住宅", date: "2026-12-28" },
  ]);
});

function datesFrom(today: string, to: string, dates: string[]) {
  return expectedLoanRepayments({
    today: day(today),
    to: day(to),
    transactions: dates.map((date) => payment(date)),
  }).map(({ date }) => date);
}

// The month-end loans below are due on the last day. 2026-10-31 is a
// Saturday, so October's repayment posted on Monday 11/02.
it("expects October's month-end repayment that a weekend moved into November", () => {
  expect(datesFrom("2026-11-02", "2026-12-31", ["2026-08-31", "2026-09-30"])).toEqual([
    "2026-11-02",
    "2026-11-30",
    "2026-12-31",
  ]);
});

it("still expects November's own repayment after October's posted in November", () => {
  const history = ["2026-08-31", "2026-09-30", "2026-11-02"];

  expect(datesFrom("2026-11-03", "2026-12-31", history)).toEqual(["2026-11-30", "2026-12-31"]);
  expect(datesFrom("2026-11-04", "2026-12-31", history)).toEqual(["2026-11-30", "2026-12-31"]);
});

it("keeps a month-end day learned from 30-day months on the last day", () => {
  // 2027-01-31 is a Sunday, so January's repayment falls on 02-01.
  expect(
    datesFrom("2026-12-03", "2027-01-31", ["2026-08-31", "2026-09-30", "2026-11-02", "2026-11-30"]),
  ).toEqual(["2026-12-31"]);
  expect(datesFrom("2026-12-03", "2027-01-31", ["2026-09-30", "2026-11-02", "2026-11-30"])).toEqual(
    ["2026-12-31"],
  );
  expect(datesFrom("2026-12-03", "2026-12-31", ["2026-09-30", "2026-11-30"])).toEqual([
    "2026-12-31",
  ]);
});

it("counts a repayment the year-end bank holidays held over as paid", () => {
  // Banks close from 12/31 to 1/3, so December's repayment, due Thursday
  // 12/31, posts on Monday 2027-01-04. 2027-01-31 is a Sunday.
  expect(datesFrom("2027-01-05", "2027-02-26", ["2026-11-02", "2026-11-30", "2027-01-04"])).toEqual(
    ["2027-02-01"],
  );
});

it("still expects last month's repayment that has not posted when the month turns", () => {
  // Due on the 30th. November's has not posted by December 1st.
  const history = ["2026-09-30", "2026-10-30"];

  expect(datesFrom("2026-11-30", "2026-12-31", history)).toEqual(["2026-11-30", "2026-12-30"]);
  expect(datesFrom("2026-12-01", "2026-12-31", history)).toEqual(["2026-12-01", "2026-12-30"]);
});

it("expects each of several loans that share an account, description and category", () => {
  const large = { amount: v.parse(yenSchema, -80_000) };
  const small = { amount: v.parse(yenSchema, -30_000) };

  // November's smaller repayment has not posted. 2026-12-27 is a Sunday.
  expect(
    expected(
      [payment("2026-10-27", large), payment("2026-10-27", small), payment("2026-11-27", large)],
      "2026-12-31",
    ).map(({ date, amount }) => ({ date, amount })),
  ).toEqual([
    { date: "2026-12-03", amount: 30_000 },
    { date: "2026-12-28", amount: 30_000 },
    { date: "2026-12-28", amount: 80_000 },
  ]);
});
