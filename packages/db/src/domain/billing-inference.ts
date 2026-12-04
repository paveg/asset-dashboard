import * as v from "valibot";
import {
  WITHDRAWAL_MONTH_OFFSETS,
  yenSchema,
  type BillingRule,
  type BillingSource,
  type IsoDate,
  type YearMonth,
  type Yen,
} from "../types.ts";
import { addMonths, dayInMonth, daysBetween, monthOf } from "./calendar.ts";
import { dueOf, dueRuleOf } from "./monthly-series.ts";

// A payment of a card's bill, positive: a bank's transfer to the card, or a
// confirmed statement the crawler scraped.
export type BillPayment = { date: IsoDate; amount: Yen };

// A transaction the card bills, as CardSpending: spending is negative, a
// refund positive.
export type BilledRow = { date: IsoDate; amount: Yen };

// A rule must match the bill in at least MIN_MATCHED_MONTHS of the latest
// CHECKED_MONTHS withdrawal months.
const CHECKED_MONTHS = 6;
const MIN_MATCHED_MONTHS = 3;
// A bill matches the spending of a period within the larger of these, for
// a foreign purchase converted at another rate or a small fee. A looser
// tolerance lets the sums of periods a few days apart match the same bill,
// since steady spending moves a sum little from one day to the next.
const TOLERANCE_YEN = 500;
const TOLERANCE_RATE = 0.005;
// The issuer may book a purchase up to this many days after the date
// MoneyForward lists, so a purchase this close before a closing day may be
// billed in the next period. Of those, only the MAX_LAGGED_ROWS largest are
// tried both ways, which bounds the sums tried at 256 a month.
const POSTING_LAG_DAYS = 2;
const MAX_LAGGED_ROWS = 8;
// Candidates spread over more days than this that fit as well as the winner
// leave the closing day somewhere among them, as for a card used about the
// same every day.
const MAX_SPAN_DAYS = 10;
// A rival that matches as many months as the winner leaves no rule unless
// the winner's sums came this many times closer to the bills.
const MISS_MARGIN = 2;
// A card with no rule is expected at the largest of this many latest bills.
const RECENT_MONTHS = 3;
const WEEKEND_SHIFT_DAYS = 2;

// The candidate rules without the withdrawal day, ordered by how late in the
// months before the withdrawal the period ends: 1日締め翌々月 first, 末日締め
// 翌月 last. Neighbours differ by a day of spending.
const CANDIDATES = WITHDRAWAL_MONTH_OFFSETS.toSorted((a, b) => b - a).flatMap((offset) =>
  Array.from({ length: 31 }, (_, index) => ({
    closingDay: index + 1,
    withdrawalMonthOffset: offset,
  })),
);

// The earliest transaction billingSourceOf reads: the earliest a period of
// the earliest month it checks can start, less the posting lag.
export function billingHistoryStart(today: IsoDate): IsoDate {
  return dayInMonth(addMonths(monthOf(today), -(CHECKED_MONTHS + 4)), 1);
}

// How the forecast withdraws a card's spending. A configured rule always
// wins. Otherwise the card needs a settlement bank and a rule inferred from
// its bills:
//
// 1. The withdrawal day is the day, moved off a weekend to the Monday after,
//    that explains the most bill dates, as a bank debit's (dueRuleOf). A
//    bill explains its due month, and the bills of one month add up.
// 2. Each candidate closing day and month offset sums the spending of the
//    period it bills in each of the latest CHECKED_MONTHS months, and matches
//    a month whose bill is within the tolerance of that sum. Each purchase
//    dated up to POSTING_LAG_DAYS before either end of the period may count
//    in the next period instead, so a purchase booked late still matches.
// 3. The candidate that matches the most months wins, then the one whose
//    sums by date came closest to the bills, then the later closing day,
//    which withdraws spending no later than it is. It must match at least
//    MIN_MATCHED_MONTHS. A candidate away from it that matches as many
//    months leaves no rule, unless the winner's sums came MISS_MARGIN times
//    closer to the bills (chooseClosing).
// 4. When the neighbours that match all but one month as many as the winner
//    span more than MAX_SPAN_DAYS of one offset, the closing day is anywhere
//    in them. The rule takes the latest of them, and earliestClosingDay the
//    earliest, so the forecast can count every purchase the next bill may
//    hold (billingPeriods). Neighbours across both offsets leave no rule, as
//    for a card that bills one subscription.
//
// A card with no rule and no spending since the first of last month stays
// out. A card whose bills keep a day but fit no single rule is expected at
// the largest of its latest RECENT_MONTHS bills.
export function billingSourceOf({
  configured,
  hasBank,
  payments,
  statements,
  spending,
  today,
}: {
  configured: BillingRule | null;
  hasBank: boolean;
  payments: BillPayment[];
  statements: BillPayment[];
  spending: BilledRow[];
  today: IsoDate;
}): BillingSource {
  if (configured) return { source: "configured", rule: configured };
  const usedSince = dayInMonth(addMonths(monthOf(today), -1), 1);
  const unused = !spending.some((row) => usedSince <= row.date && row.date <= today);
  if (!hasBank) return { source: "none", reason: unused ? "unused" : "no-settlement-bank" };

  // A statement in the month of a payment, or a weekend shift from one, is
  // the same bill.
  const paid = payments.filter((row) => row.date <= today);
  const bills = [
    ...paid,
    ...statements.filter(
      (row) =>
        row.date <= today &&
        !paid.some(
          (payment) =>
            monthOf(payment.date) === monthOf(row.date) ||
            Math.abs(daysBetween(payment.date, row.date)) <= WEEKEND_SHIFT_DAYS,
        ),
    ),
  ];
  if (new Set(bills.map((row) => monthOf(row.date))).size < MIN_MATCHED_MONTHS) {
    return { source: "none", reason: unused ? "unused" : "few-withdrawals" };
  }
  const due = dueRuleOf(bills, ["later"]);
  const billed = new Map<YearMonth, number>();
  for (const row of bills) {
    const month = dueOf(row.date, due)?.month;
    if (month) billed.set(month, (billed.get(month) ?? 0) + row.amount);
  }
  const checked = [...billed].toSorted(([a], [b]) => (a < b ? 1 : -1)).slice(0, CHECKED_MONTHS);
  if (checked.length < MIN_MATCHED_MONTHS) {
    return { source: "none", reason: unused ? "unused" : "irregular-day" };
  }

  const ledger = ledgerOf(spending);
  // The closing date of each month and closing day, by dayNumber.
  const closings = new Map<string, number>();
  const closingOf = (month: YearMonth, closingDay: number) => {
    const key = `${month}-${closingDay}`;
    const day = closings.get(key) ?? dayNumber(dayInMonth(month, closingDay));
    closings.set(key, day);
    return day;
  };
  const fits = CANDIDATES.map((candidate) => {
    let matched = 0;
    let miss = 0;
    for (const [month, bill] of checked) {
      const closingMonth = addMonths(month, -candidate.withdrawalMonthOffset);
      const start = closingOf(addMonths(closingMonth, -1), candidate.closingDay) + 1;
      const end = closingOf(closingMonth, candidate.closingDay);
      const gap = ledger.spent(start, end) - bill;
      miss += Math.abs(gap);
      // A late purchase from the period before adds its spending, and one
      // from the end of this period takes its spending out.
      const lagged = [
        ...ledger.amounts(start - POSTING_LAG_DAYS, start - 1).map((amount) => -amount),
        ...ledger.amounts(end + 1 - POSTING_LAG_DAYS, end),
      ]
        .toSorted((a, b) => Math.abs(b) - Math.abs(a))
        .slice(0, MAX_LAGGED_ROWS);
      const tolerance = Math.max(TOLERANCE_YEN, bill * TOLERANCE_RATE);
      if (reachable(gap, lagged, tolerance)) matched++;
    }
    return { candidate, matched, miss };
  });
  const choice = chooseClosing(fits);
  if (typeof choice !== "string") {
    const { candidate, earliestClosingDay, matched } = choice;
    return {
      source: "inferred",
      rule: { ...candidate, withdrawalDay: due.day },
      earliestClosingDay,
      matchedMonths: matched,
      checkedMonths: checked.length,
    };
  }
  const reason = choice;
  if (unused) return { source: "none", reason: "unused" };
  const recent = checked.slice(0, RECENT_MONTHS).map(([, bill]) => bill);
  return {
    source: "recent",
    withdrawalDay: due.day,
    amount: v.parse(yenSchema, Math.max(...recent)),
    months: recent.length,
    reason,
  };
}

// Whether `gap` plus the sum of some of `deltas` is within `tolerance` of 0.
function reachable(gap: number, deltas: number[], tolerance: number): boolean {
  for (let subset = 0; subset < 1 << deltas.length; subset++) {
    let sum = gap;
    for (const [index, delta] of deltas.entries()) {
      if (subset & (1 << index)) sum += delta;
    }
    if (Math.abs(sum) <= tolerance) return true;
  }
  return false;
}

// How well a candidate closing day and offset fit the bills: the months
// it matches, and how far its sums by date came from the bills in total.
export type CandidateFit = {
  candidate: { closingDay: number; withdrawalMonthOffset: 1 | 2 };
  matched: number;
  miss: number;
};

// The closing day and offset among `fits`, given in CANDIDATES order, with
// the earliest closing day of a range (see billingSourceOf, steps 3 and 4):
//
// - The winner matches the most months, then misses least, then closes
//   latest. It must match MIN_MATCHED_MONTHS, else "mismatch".
// - Its run is the candidates around it that each match all but one month
//   as many, or more.
// - A candidate outside the run that matches as many months as the winner
//   is a rival. The winner stands only if its miss is under 1 / MISS_MARGIN
//   of every rival's, else "ambiguous".
// - A run wider than MAX_SPAN_DAYS is a range: the latest closing day, and
//   the earliest. A range across both offsets is "ambiguous".
export function chooseClosing(fits: CandidateFit[]):
  | {
      candidate: CandidateFit["candidate"];
      earliestClosingDay: number | null;
      matched: number;
    }
  | "mismatch"
  | "ambiguous" {
  const [head] = fits;
  if (!head) return "mismatch";
  const winner = fits.reduce(
    (best, fit) =>
      fit.matched > best.matched || (fit.matched === best.matched && fit.miss <= best.miss)
        ? fit
        : best,
    head,
  );
  if (winner.matched < MIN_MATCHED_MONTHS) return "mismatch";
  const near = (fit: CandidateFit | undefined) =>
    fit !== undefined && fit.matched >= winner.matched - 1;
  const at = fits.indexOf(winner);
  let first = at;
  let last = at;
  while (near(fits[first - 1])) first--;
  while (near(fits[last + 1])) last++;
  const rivals = fits.filter(
    (fit, index) => (index < first || last < index) && fit.matched === winner.matched,
  );
  if (rivals.some((rival) => rival.miss <= winner.miss * MISS_MARGIN)) return "ambiguous";
  const run = fits.slice(first, last + 1);
  if (run.length <= MAX_SPAN_DAYS) {
    return { candidate: winner.candidate, earliestClosingDay: null, matched: winner.matched };
  }
  const [earliest = winner, latest = winner] = [run[0], run.at(-1)];
  if (earliest.candidate.withdrawalMonthOffset !== latest.candidate.withdrawalMonthOffset) {
    return "ambiguous";
  }
  return {
    candidate: latest.candidate,
    earliestClosingDay: earliest.candidate.closingDay,
    matched: winner.matched,
  };
}

// The amounts of the rows from day `from` through day `to`, both inclusive
// and counted by dayNumber, and their net spending as a positive amount: a
// refund lowers it. Days as numbers keep the 372 sums of a card cheap.
function ledgerOf(rows: BilledRow[]): {
  amounts: (from: number, to: number) => number[];
  spent: (from: number, to: number) => number;
} {
  const sorted = rows
    .map((row) => ({ day: dayNumber(row.date), amount: row.amount }))
    .toSorted((a, b) => a.day - b.day);
  const prefix = [0];
  for (const row of sorted) prefix.push((prefix.at(-1) ?? 0) - row.amount);
  // How many rows fall on or before `day`.
  const upTo = (day: number) => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((sorted[middle]?.day ?? day) <= day) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  return {
    amounts: (from, to) => sorted.slice(upTo(from - 1), upTo(to)).map((row) => row.amount),
    spent: (from, to) => (prefix[upTo(to)] ?? 0) - (prefix[upTo(from - 1)] ?? 0),
  };
}

function dayNumber(date: IsoDate): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}
