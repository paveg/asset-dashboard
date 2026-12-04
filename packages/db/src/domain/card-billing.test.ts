import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, yenSchema, type BillingRule } from "../types.ts";
import { addDays } from "./calendar.ts";
import {
  billingPeriods,
  withCardEstimates,
  type CardSpending,
  type PeriodRule,
} from "./card-billing.ts";
import type { CardWithdrawal } from "./cash-flow.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const account = (externalId: string) => ({ externalId, name: externalId, institution: "Test" });

function rule(
  closingDay: number,
  withdrawalDay: number,
  withdrawalMonthOffset: 1 | 2 = 1,
): BillingRule {
  return { closingDay, withdrawalDay, withdrawalMonthOffset };
}

function periods(billing: BillingRule, from: string, to: string) {
  return billingPeriods(billing, day(from), day(to)).map(({ start, end, withdrawalDate }) => ({
    start,
    end,
    withdrawalDate,
  }));
}

describe("billingPeriods", () => {
  it("withdraws a month-end closing on the next month's withdrawal day", () => {
    expect(periods(rule(31, 10), "2026-12-01", "2026-12-31")).toEqual([
      { start: "2026-11-01", end: "2026-11-30", withdrawalDate: "2026-12-10" },
    ]);
  });

  it("closes a day-31 or day-30 period on the last day of a shorter month", () => {
    expect(periods(rule(31, 10), "2027-03-01", "2027-03-31")).toEqual([
      { start: "2027-02-01", end: "2027-02-28", withdrawalDate: "2027-03-10" },
    ]);
    expect(periods(rule(30, 10), "2027-03-01", "2027-04-30")).toEqual([
      { start: "2027-01-31", end: "2027-02-28", withdrawalDate: "2027-03-10" },
      { start: "2027-03-01", end: "2027-03-30", withdrawalDate: "2027-04-12" },
    ]);
  });

  it("withdraws two months after the closing month with an offset of 2", () => {
    expect(periods(rule(15, 4, 2), "2026-12-01", "2026-12-31")).toEqual([
      { start: "2026-09-16", end: "2026-10-15", withdrawalDate: "2026-12-04" },
    ]);
  });

  it("moves a weekend withdrawal to Monday, even into the next month", () => {
    // 2026-12-27 is a Sunday and 2026-10-31 a Saturday.
    expect(periods(rule(31, 27), "2026-12-01", "2026-12-31")).toEqual([
      { start: "2026-11-01", end: "2026-11-30", withdrawalDate: "2026-12-28" },
    ]);
    expect(periods(rule(15, 31), "2026-11-01", "2026-11-30")).toEqual([
      { start: "2026-08-16", end: "2026-09-15", withdrawalDate: "2026-11-02" },
      { start: "2026-09-16", end: "2026-10-15", withdrawalDate: "2026-11-30" },
    ]);
    expect(periods(rule(15, 31), "2026-10-01", "2026-10-31")).toEqual([]);
  });

  it("includes a withdrawal on the first or last day of the range", () => {
    // 2027-01-10 is a Sunday.
    expect(periods(rule(31, 10), "2026-12-10", "2027-01-11")).toEqual([
      { start: "2026-11-01", end: "2026-11-30", withdrawalDate: "2026-12-10" },
      { start: "2026-12-01", end: "2026-12-31", withdrawalDate: "2027-01-11" },
    ]);
  });
});

function spending(cardExternalId: string, date: string, amount: number): CardSpending {
  return { cardExternalId, date: day(date), amount: v.parse(yenSchema, amount) };
}

function scraped(card: string, date: string, amount: number): CardWithdrawal {
  return {
    card: account(card),
    settlementBankExternalId: "bank",
    statementMonth: v.parse(yearMonthSchema, "2026-11"),
    date: day(date),
    amount: v.parse(yenSchema, amount),
    basis: { kind: "unconfirmed" },
  };
}

function estimates({
  from = "2026-12-01",
  to = "2027-01-31",
  today = "2026-12-03",
  billings = { card: rule(15, 10) },
  recent = [],
  rows = [],
  scrapedRows = [],
}: {
  from?: string;
  to?: string;
  today?: string;
  billings?: Record<string, PeriodRule>;
  recent?: { card: string; withdrawalDay: number; amount: number }[];
  rows?: CardSpending[];
  scrapedRows?: CardWithdrawal[];
}) {
  return withCardEstimates({
    from: day(from),
    to: day(to),
    today: day(today),
    scraped: scrapedRows,
    billings: Object.entries(billings).map(([card, billing]) => ({
      card: account(card),
      settlementBankExternalId: "bank",
      rule: billing,
    })),
    recent: recent.map(({ card, withdrawalDay, amount }) => ({
      card: account(card),
      settlementBankExternalId: "bank",
      withdrawalDay,
      amount: v.parse(yenSchema, amount),
      months: 3,
    })),
    spending: rows,
  }).map(({ card, date, amount, basis, statementMonth }) => ({
    card: card.externalId,
    statementMonth,
    date,
    amount,
    basis,
  }));
}

describe("withCardEstimates", () => {
  it("sums each period's net spending and marks the period still open as of today", () => {
    expect(
      estimates({
        rows: [
          spending("card", "2026-10-15", -9_999),
          spending("card", "2026-10-16", -30_000),
          spending("card", "2026-11-15", -12_000),
          spending("card", "2026-11-03", 2_000),
          spending("card", "2026-11-16", -8_000),
          spending("card", "2026-12-02", -4_500),
          spending("other", "2026-11-20", -70_000),
        ],
      }),
    ).toEqual([
      {
        card: "card",
        statementMonth: "2026-11",
        date: "2026-12-10",
        amount: 40_000,
        basis: {
          kind: "estimated",
          periodStart: "2026-10-16",
          periodEnd: "2026-11-15",
          open: false,
        },
      },
      {
        card: "card",
        statementMonth: "2026-12",
        date: "2027-01-11",
        amount: 12_500,
        basis: {
          kind: "estimated",
          periodStart: "2026-11-16",
          periodEnd: "2026-12-15",
          open: true,
        },
      },
    ]);
  });

  it("keeps a period open on its closing day", () => {
    const [estimate] = estimates({
      to: "2026-12-31",
      today: "2026-11-15",
      rows: [spending("card", "2026-11-15", -1_000)],
    });

    expect(estimate?.basis).toMatchObject({ open: true });
  });

  it("lets a scraped withdrawal of the same card in the same month replace the estimate", () => {
    expect(
      estimates({
        billings: { card: rule(15, 10), other: rule(15, 10) },
        rows: [
          spending("card", "2026-11-01", -40_000),
          spending("card", "2026-12-01", -12_000),
          spending("other", "2026-11-01", -7_000),
        ],
        scrapedRows: [scraped("card", "2026-12-28", 41_000)],
      }),
    ).toEqual([
      {
        card: "card",
        statementMonth: "2026-11",
        date: "2026-12-28",
        amount: 41_000,
        basis: { kind: "unconfirmed" },
      },
      expect.objectContaining({ card: "card", date: "2027-01-11", amount: 12_000 }),
      expect.objectContaining({ card: "other", date: "2026-12-10", amount: 7_000 }),
    ]);
  });

  // 2026-10-31 is a Saturday, so that withdrawal moves to 11/2 and November
  // holds two periods' withdrawals: 11/2 and 11/30.
  it("replaces only the period a scraped withdrawal stands for when a month holds two", () => {
    expect(twoInNovember("2026-11-02")).toEqual([
      ["2026-11-02", 30_000, "unconfirmed"],
      ["2026-11-30", 50_000, "estimated"],
    ]);
    expect(twoInNovember("2026-11-30")).toEqual([
      ["2026-11-30", 30_000, "unconfirmed"],
      ["2026-11-02", 30_000, "estimated"],
    ]);
  });

  it("matches a scraped withdrawal dated before its weekend shift to the shifted period", () => {
    expect(
      estimates({
        from: "2026-10-01",
        to: "2026-11-30",
        today: "2026-10-01",
        billings: { card: rule(15, 31) },
        rows: [spending("card", "2026-09-01", -30_000), spending("card", "2026-10-01", -50_000)],
        scrapedRows: [scraped("card", "2026-10-31", 30_000)],
      }).map(({ date, basis }) => [date, basis.kind]),
    ).toEqual([
      ["2026-10-31", "unconfirmed"],
      ["2026-11-30", "estimated"],
    ]);
  });

  it("keeps every estimate when a scraped withdrawal is in no period's month or weekend shift", () => {
    expect(
      estimates({
        rows: [spending("card", "2026-11-01", -40_000), spending("card", "2026-12-01", -12_000)],
        scrapedRows: [scraped("card", "2026-11-27", 38_000)],
      }).map(({ date, amount, basis }) => [date, amount, basis.kind]),
    ).toEqual([
      ["2026-11-27", 38_000, "unconfirmed"],
      ["2026-12-10", 40_000, "estimated"],
      ["2027-01-11", 12_000, "estimated"],
    ]);
  });

  it("estimates nothing for a period without net spending", () => {
    expect(
      estimates({
        rows: [spending("card", "2026-11-01", -3_000), spending("card", "2026-11-02", 3_000)],
      }),
    ).toEqual([]);
  });

  it("expects a card with recent bills only on each withdrawal day, but in a scraped month", () => {
    // 2027-01-10 is a Sunday.
    expect(
      estimates({
        billings: {},
        recent: [{ card: "other", withdrawalDay: 10, amount: 42_000 }],
        scrapedRows: [scraped("other", "2026-12-10", 40_000)],
      }),
    ).toEqual([
      {
        card: "other",
        statementMonth: "2026-11",
        date: "2026-12-10",
        amount: 40_000,
        basis: { kind: "unconfirmed" },
      },
      {
        card: "other",
        statementMonth: "2026-12",
        date: "2027-01-11",
        amount: 42_000,
        basis: { kind: "recent", months: 3 },
      },
    ]);
  });
});

// The amount withdrawn through each withdrawal date, in date order.
function runningTotals(rows: { date: string; amount: number }[]) {
  return rows.map(({ date }) =>
    rows.filter((row) => row.date <= date).reduce((sum, row) => sum + row.amount, 0),
  );
}

describe("withCardEstimates with a range of closing days", () => {
  // A purchase every day from August 8 through today, December 5.
  const daily = Array.from({ length: 120 }, (_, index) =>
    spending("card", addDays(day("2026-08-08"), index), -(1_000 + ((index * 7_919) % 9_000))),
  );
  // Withdrawn on the 10th of the next month, closing anywhere from the 8th
  // through the 22nd.
  const range = { ...rule(22, 10), earliestClosingDay: 8 };
  const closingDays = Array.from({ length: 15 }, (_, index) => 8 + index);

  // From December 1 the first bill is November's, closed, then December's,
  // open. From December 11 the first is December's.
  it.each(["2026-12-01", "2026-12-11"])(
    "never withdraws less by any date than the true closing day would, from %s",
    (from) => {
      const forecast = (billing: PeriodRule) =>
        estimates({
          from,
          to: "2027-02-28",
          today: "2026-12-05",
          billings: { card: billing },
          rows: daily,
        });
      const ours = forecast(range);
      for (const closingDay of closingDays) {
        const truth = forecast(rule(closingDay, 10));
        expect(ours.map(({ date }) => date)).toEqual(truth.map(({ date }) => date));
        expect(ours[0]?.amount).toBeGreaterThanOrEqual(truth[0]?.amount ?? 0);
        runningTotals(ours).forEach((total, index) =>
          expect(total).toBeGreaterThanOrEqual(runningTotals(truth)[index] ?? 0),
        );
      }
    },
  );

  it("starts the first period not scraped after the earliest closing day", () => {
    expect(
      estimates({
        from: "2026-12-01",
        to: "2027-01-31",
        billings: { card: range },
        rows: daily,
        scrapedRows: [scraped("card", "2026-12-10", 50_000)],
      }).map(({ date, basis }) => [date, basis]),
    ).toEqual([
      ["2026-12-10", { kind: "unconfirmed" }],
      [
        "2027-01-11",
        { kind: "estimated", periodStart: "2026-11-09", periodEnd: "2026-12-22", open: true },
      ],
    ]);
  });
});

// Rule 15 / 31 with spending in both periods paid in November 2026.
function twoInNovember(scrapedDate: string) {
  return estimates({
    from: "2026-11-01",
    to: "2026-11-30",
    today: "2026-11-01",
    billings: { card: rule(15, 31) },
    rows: [spending("card", "2026-09-01", -30_000), spending("card", "2026-10-01", -50_000)],
    scrapedRows: [scraped("card", scrapedDate, 30_000)],
  }).map(({ date, amount, basis }) => [date, amount, basis.kind]);
}
