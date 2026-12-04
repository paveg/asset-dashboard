import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, yenSchema, type BillingRule } from "../types.ts";
import {
  billingSourceOf,
  chooseClosing,
  type BilledRow,
  type BillPayment,
  type CandidateFit,
} from "./billing-inference.ts";
import { addDays, addMonths, dayInMonth, nextWeekday } from "./calendar.ts";

const day = (date: string) => v.parse(isoDateSchema, date);
const yen = (amount: number) => v.parse(yenSchema, amount);
const today = day("2026-12-05");

// A purchase on about half the days from February through yesterday, now
// and then a large one, and two subscriptions, of amounts that a fixed seed
// makes look random.
function dailySpending(): BilledRow[] {
  let seed = 7;
  const next = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const rows: BilledRow[] = [];
  for (let date = day("2026-02-01"); date < today; date = addDays(date, 1)) {
    if (next() < 0.55) rows.push({ date, amount: yen(-Math.round(Math.exp(6.5 + next() * 3.5))) });
    if (next() < 0.03) rows.push({ date, amount: yen(-(20_000 + Math.floor(next() * 60_000))) });
    if (date.endsWith("-03")) rows.push({ date, amount: yen(-1_490) });
    if (date.endsWith("-20")) rows.push({ date, amount: yen(-8_200) });
  }
  return rows;
}

// The bills the issuer withdraws under `rule` from June on, through today:
// each one the spending of its period, on the withdrawal day or the Monday
// after a weekend. bookedLate moves a purchase into the next period.
function bills(rule: BillingRule, spending: BilledRow[], bookedLate: BilledRow[] = []) {
  const payments: BillPayment[] = [];
  for (let month = v.parse(yearMonthSchema, "2026-06"); month <= "2026-12";) {
    const closingMonth = addMonths(month, -rule.withdrawalMonthOffset);
    const start = addDays(dayInMonth(addMonths(closingMonth, -1), rule.closingDay), 1);
    const end = dayInMonth(closingMonth, rule.closingDay);
    const inPeriod = (row: BilledRow) => {
      const late = bookedLate.includes(row) ? 2 : 0;
      const booked = addDays(row.date, late);
      return start <= booked && booked <= end;
    };
    const amount = -spending.filter(inPeriod).reduce((sum, row) => sum + row.amount, 0);
    const date = nextWeekday(dayInMonth(month, rule.withdrawalDay));
    if (date <= today) payments.push({ date, amount: yen(amount) });
    month = addMonths(month, 1);
  }
  return payments;
}

function infer({
  payments,
  spending,
  statements = [],
  configured = null,
  hasBank = true,
}: {
  payments: BillPayment[];
  spending: BilledRow[];
  statements?: BillPayment[];
  configured?: BillingRule | null;
  hasBank?: boolean;
}) {
  return billingSourceOf({ configured, hasBank, payments, statements, spending, today });
}

const rule = (closingDay: number, withdrawalDay: number, withdrawalMonthOffset: 1 | 2 = 1) => ({
  closingDay,
  withdrawalDay,
  withdrawalMonthOffset,
});

describe("billingSourceOf", () => {
  // 2026-06-27 is a Saturday and 2026-09-27 a Sunday, so the 27日 bills of
  // those months come on Monday.
  it.each([
    ["15日締め翌月10日", rule(15, 10)],
    ["末日締め翌月26日", rule(31, 26)],
    ["5日締め翌月4日", rule(5, 4)],
    ["27日締め翌月27日", rule(27, 27)],
    ["10日締め翌月4日", rule(10, 4)],
    ["末日締め翌々月4日", rule(31, 4, 2)],
  ])("infers %s from six months of bills", (_, billing) => {
    const spending = dailySpending();

    expect(infer({ payments: bills(billing, spending), spending })).toEqual({
      source: "inferred",
      rule: billing,
      earliestClosingDay: null,
      matchedMonths: 6,
      checkedMonths: 6,
    });
  });

  it("still infers the rule when a fee, a refund and a split payment are billed", () => {
    const billing = rule(15, 10);
    const spending = [
      ...dailySpending(),
      { date: day("2026-07-20"), amount: yen(-1_375) },
      { date: day("2026-08-03"), amount: yen(4_800) },
    ];
    const split = { date: day("2026-09-01"), amount: yen(-120_000) };
    const payments = bills(billing, [...spending, split]).map((payment) =>
      // The issuer bills the 120,000 in two halves, on 10/10 and 11/10.
      payment.date === "2026-10-12" || payment.date === "2026-11-10"
        ? {
            ...payment,
            amount: yen(payment.amount - (payment.date === "2026-10-12" ? 60_000 : -60_000)),
          }
        : payment,
    );

    expect(infer({ payments, spending: [...spending, split] })).toEqual({
      source: "inferred",
      rule: billing,
      earliestClosingDay: null,
      matchedMonths: 4,
      checkedMonths: 6,
    });
  });

  it("matches a month whose large purchase before the closing day was booked in the next period", () => {
    const billing = rule(15, 10);
    const late = ["2026-05-14", "2026-06-15", "2026-08-14", "2026-10-15"].map((date) => ({
      date: day(date),
      amount: yen(-50_000),
    }));
    const onTime = ["2026-07-15", "2026-09-15"].map((date) => ({
      date: day(date),
      amount: yen(-50_000),
    }));
    const spending = [...dailySpending(), ...late, ...onTime];

    expect(infer({ payments: bills(billing, spending, late), spending })).toEqual({
      source: "inferred",
      rule: billing,
      earliestClosingDay: null,
      matchedMonths: 6,
      checkedMonths: 6,
    });
  });

  it("checks the confirmed statements of months no bank payment covers", () => {
    const billing = rule(15, 10);
    const spending = dailySpending();
    const all = bills(billing, spending);

    expect(infer({ payments: all.slice(0, 3), statements: all, spending })).toMatchObject({
      source: "inferred",
      rule: billing,
      checkedMonths: 6,
    });
  });

  it("takes a statement dated before its bill's weekend shift as the same bill", () => {
    const billing = rule(15, 31);
    const spending = dailySpending();
    const payments = bills(billing, spending);
    // 2026-10-31 is a Saturday, so the bank paid October's bill on 11/2.
    const shifted = payments.find((payment) => payment.date === "2026-11-02");

    expect(shifted).toBeDefined();
    expect(
      infer({
        payments,
        statements: shifted ? [{ ...shifted, date: day("2026-10-31") }] : [],
        spending,
      }),
    ).toEqual({
      source: "inferred",
      rule: billing,
      earliestClosingDay: null,
      matchedMonths: 6,
      checkedMonths: 6,
    });
  });

  it("infers no rule from bills of fewer than three months", () => {
    const spending = dailySpending();

    expect(infer({ payments: bills(rule(15, 10), spending).slice(-2), spending })).toEqual({
      source: "none",
      reason: "few-withdrawals",
    });
  });

  it("infers no rule from bills that keep no day of the month", () => {
    const spending = dailySpending();
    const payments = ["2026-07-03", "2026-08-12", "2026-09-21", "2026-10-29"].map((date) => ({
      date: day(date),
      amount: yen(80_000),
    }));

    expect(infer({ payments, spending })).toEqual({ source: "none", reason: "irregular-day" });
  });

  it("expects the largest recent bill when every rule fits a card that bills one subscription", () => {
    const spending = Array.from({ length: 10 }, (_, index) => ({
      date: dayInMonth(addMonths(v.parse(yearMonthSchema, "2026-02"), index), 5),
      amount: yen(-1_980),
    }));
    const payments = bills(rule(15, 27), spending);

    expect(infer({ payments, spending })).toEqual({
      source: "recent",
      withdrawalDay: 27,
      amount: 1_980,
      months: 3,
      reason: "ambiguous",
    });
  });

  it("gives the range of closing days that fit a card used on the same days each month", () => {
    // Purchases on the 3rd and the 25th only, so any closing day from the
    // 3rd through the 24th bills the same, and the 25th and 26th match if
    // the 25th's purchase was booked late.
    const spending = Array.from({ length: 10 }, (_, index) => {
      const month = addMonths(v.parse(yearMonthSchema, "2026-02"), index);
      return [
        { date: dayInMonth(month, 3), amount: yen(-(20_000 + index * 3_100)) },
        { date: dayInMonth(month, 25), amount: yen(-(40_000 - index * 1_700)) },
      ];
    }).flat();

    expect(infer({ payments: bills(rule(15, 10), spending), spending })).toEqual({
      source: "inferred",
      rule: rule(26, 10),
      earliestClosingDay: 3,
      matchedMonths: 6,
      checkedMonths: 6,
    });
  });

  it("infers no rule when the bills fit two offsets a month apart", () => {
    // Every period of 15日締め holds 50,000 of spending, split over days
    // that move from month to month, so 翌月 and 翌々月 both fit.
    const spending = Array.from({ length: 10 }, (_, index) => {
      const month = addMonths(v.parse(yearMonthSchema, "2026-02"), index);
      return [
        { date: dayInMonth(month, 13 + (index % 3)), amount: yen(-(20_000 + index * 1_000)) },
        { date: dayInMonth(month, 16 + (index % 3)), amount: yen(-(30_000 - (index + 1) * 1_000)) },
      ];
    }).flat();
    const payments = bills(rule(15, 10), spending);

    expect(infer({ payments, spending })).toMatchObject({
      source: "recent",
      reason: "ambiguous",
    });
  });

  it("expects the largest recent bill when no rule matches the bills", () => {
    const spending = dailySpending();
    const payments = ["2026-07-10", "2026-08-10", "2026-09-10", "2026-10-12", "2026-11-10"].map(
      (date, index) => ({
        date: day(date),
        amount: yen([5_000, 9_000, 7_000, 8_000, 6_000][index] ?? 0),
      }),
    );

    expect(infer({ payments, spending })).toEqual({
      source: "recent",
      withdrawalDay: 10,
      amount: 8_000,
      months: 3,
      reason: "mismatch",
    });
  });

  it("keeps a configured rule over the bills", () => {
    const spending = dailySpending();
    const configured = rule(20, 5);

    expect(infer({ payments: bills(rule(15, 10), spending), spending, configured })).toEqual({
      source: "configured",
      rule: configured,
    });
  });

  it("infers nothing for a card without a settlement bank", () => {
    const spending = dailySpending();

    expect(infer({ payments: [], spending, hasBank: false })).toEqual({
      source: "none",
      reason: "no-settlement-bank",
    });
  });

  it("leaves out, as unused, a card with no rule and no spending since last month", () => {
    const spending = dailySpending().filter((row) => row.date < "2026-11-01");

    expect(infer({ payments: [], spending })).toEqual({ source: "none", reason: "unused" });
    expect(infer({ payments: [], spending, hasBank: false })).toEqual({
      source: "none",
      reason: "unused",
    });
  });
});

// The 62 candidates in order, 翌々月 then 翌月, each closing day 1 to 31. A
// candidate not listed matches 1 month and misses by far.
function fitsOf(listed: Record<string, [matched: number, miss: number]>): CandidateFit[] {
  return ([2, 1] as const).flatMap((withdrawalMonthOffset) =>
    Array.from({ length: 31 }, (_, index) => {
      const [matched, miss] = listed[`${withdrawalMonthOffset}/${index + 1}`] ?? [1, 900_000];
      return { candidate: { closingDay: index + 1, withdrawalMonthOffset }, matched, miss };
    }),
  );
}

const range = (offset: 1 | 2, from: number, to: number, fit: [number, number]) =>
  Object.fromEntries(
    Array.from({ length: to - from + 1 }, (_, index) => [`${offset}/${from + index}`, fit]),
  );

// A card billed 5日締め翌月4日: the 5th to the 10th and the 21st alone
// match all 6 months, with near misses around both.
function tied(rivalMiss: number) {
  return fitsOf({
    ...range(1, 3, 4, [5, 30_000]),
    ...range(1, 5, 10, [6, 2_000]),
    "1/5": [6, 300],
    ...range(1, 13, 16, [5, 30_000]),
    "1/21": [6, rivalMiss],
    ...range(1, 22, 24, [5, 30_000]),
    ...range(2, 30, 31, [4, 60_000]),
    ...range(1, 1, 2, [4, 60_000]),
  });
}

describe("chooseClosing", () => {
  it("keeps the winner when a rival as good misses at least twice as far", () => {
    expect(chooseClosing(tied(4_000))).toEqual({
      candidate: { closingDay: 5, withdrawalMonthOffset: 1 },
      earliestClosingDay: null,
      matched: 6,
    });
  });

  it("leaves no rule when a rival as good misses about as little", () => {
    expect(chooseClosing(tied(500))).toBe("ambiguous");
  });

  it("ignores a candidate away from the winner that matches one month fewer", () => {
    // A card billed 末日締め翌月26日 whose bill missed one month.
    expect(
      chooseClosing(fitsOf({ "1/31": [5, 2_500], "1/14": [4, 2_600], "1/15": [3, 45_000] })),
    ).toEqual({
      candidate: { closingDay: 31, withdrawalMonthOffset: 1 },
      earliestClosingDay: null,
      matched: 5,
    });
  });
});
