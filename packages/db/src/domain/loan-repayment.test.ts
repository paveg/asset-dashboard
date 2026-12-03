import { expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yenSchema } from "../types.ts";
import { expectedLoanRepayments, type BankTransaction } from "./loan-repayment.ts";

const day = (date: string) => v.parse(isoDateSchema, date);

function payment(date: string, overrides: Partial<BankTransaction> = {}): BankTransaction {
  return {
    accountExternalId: "bank",
    date: day(date),
    amount: v.parse(yenSchema, -38_500),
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
