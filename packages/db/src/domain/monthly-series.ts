import { type IsoDate, type Yen, type YearMonth } from "../types.ts";
import {
  addDays,
  addMonths,
  dayInMonth,
  daysBetween,
  monthOf,
  nextWeekday,
  previousWeekday,
} from "./calendar.ts";

// A transaction of a bank account. An outflow is negative.
export type BankTransaction = {
  accountExternalId: string;
  date: IsoDate;
  amount: Yen;
  categoryMajor: string;
  categoryMinor: string | null;
  description: string;
  isTransfer: boolean;
};

// Where a due date on a Saturday or Sunday moves: to the Monday after, as a
// bank debit does, or to the Friday before, as a salary does.
export type Shift = "later" | "earlier";

// A due date in every month: `day` (LAST_DAY for 末日), moved off a weekend
// toward `shift`.
export type DueRule = { day: number; shift: Shift };

// Payments with the same account, description and categoryMinor that pay
// monthly. paidByMonth holds the payments of each due month they pay, which
// need not be the month they posted in. regularCount is how many payments a
// month holds in at least MIN_PAID_MONTHS of the HISTORY_MONTHS months before
// today's month, and is at least 1.
export type MonthlySeries = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  rule: DueRule;
  paidByMonth: Map<YearMonth, BankTransaction[]>;
  regularCount: number;
};

const HISTORY_MONTHS = 3;
const MIN_PAID_MONTHS = 2;
// A day of the month that names the last day (末日) of every month, since
// dayInMonth moves it to the last day of a shorter month.
const LAST_DAY = 31;
// A payment may post up to this many days past its due date, in the
// direction of its shift, as around public holidays or the year-end bank
// holidays (12/31 to 1/3), which move a Thursday 12/31 debit to Monday 1/4.
const POSTING_TOLERANCE_DAYS = 4;

// The earliest transaction monthlySeries reads: the first day of the third
// month before today's, less the tolerance, since a payment due early in that
// month may post in the month before.
export function seriesHistoryStart(today: IsoDate): IsoDate {
  return addDays(
    dayInMonth(addMonths(monthOf(today), -HISTORY_MONTHS), 1),
    -POSTING_TOLERANCE_DAYS,
  );
}

// The series among `payments` that pay monthly. Each series is due on the
// rule, among the days of the month and the given shifts, whose due dates
// explain the most payments. A payment is explained when it posts on a due
// date or up to POSTING_TOLERANCE_DAYS past it in the direction of the shift,
// and it pays the month of the due date it explains. Ties go to the rule
// whose payments came least far from their due dates, then to the shift
// listed first, then to the later day, so payments on the 30th of 30-day
// months make a 末日 series.
export function monthlySeries({
  payments,
  today,
  shifts,
}: {
  payments: BankTransaction[];
  today: IsoDate;
  shifts: readonly Shift[];
}): MonthlySeries[] {
  const historyStart = seriesHistoryStart(today);
  const recent = payments
    .filter((row) => historyStart <= row.date)
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
  const groups = Map.groupBy(recent, (row) =>
    JSON.stringify([row.accountExternalId, row.description, row.categoryMinor]),
  );
  const thisMonth = monthOf(today);
  const historyMonths = Array.from({ length: HISTORY_MONTHS }, (_, i) =>
    addMonths(thisMonth, -(i + 1)),
  );

  return [...groups.values()].flatMap((rows): MonthlySeries[] => {
    const [first] = rows;
    if (!first?.categoryMinor) return [];
    const rule = dueRuleOf(rows, shifts);
    const paidByMonth = new Map<YearMonth, BankTransaction[]>();
    for (const row of rows) {
      const month = dueOf(row.date, rule)?.month;
      if (month) paidByMonth.set(month, [...(paidByMonth.get(month) ?? []), row]);
    }
    const regularCount =
      historyMonths.map((month) => paidByMonth.get(month)?.length ?? 0).toSorted((a, b) => b - a)[
        MIN_PAID_MONTHS - 1
      ] ?? 0;
    if (regularCount === 0) return [];
    const { accountExternalId, description, categoryMinor } = first;
    return [{ accountExternalId, description, categoryMinor, rule, paidByMonth, regularCount }];
  });
}

export function dueDate(month: YearMonth, rule: DueRule): IsoDate {
  const date = dayInMonth(month, rule.day);
  return rule.shift === "later" ? nextWeekday(date) : previousWeekday(date);
}

// The latest month that holds at least `count` payments, and its `count`
// payments smallest in size: one per loan or income the series pays.
export function regularPayments(
  series: MonthlySeries,
  count: number,
): { month: YearMonth; payments: BankTransaction[] } | undefined {
  const latest = [...series.paidByMonth]
    .filter(([, paid]) => paid.length >= count)
    .toSorted(([a], [b]) => compare(a, b))
    .at(-1);
  if (!latest) return undefined;
  const [month, paid] = latest;
  return {
    month,
    payments: paid.toSorted((a, b) => Math.abs(a.amount) - Math.abs(b.amount)).slice(0, count),
  };
}

// Which of `expected` each payment in `paid` pays: the one whose amount is
// closest to its own among those still unpaid, taking payments in order.
export function matchPayments(
  expected: BankTransaction[],
  paid: BankTransaction[],
): Map<BankTransaction, BankTransaction> {
  const unpaid = [...expected];
  const matches = new Map<BankTransaction, BankTransaction>();
  for (const payment of paid) {
    const [closest] = unpaid.toSorted(
      (a, b) => Math.abs(a.amount - payment.amount) - Math.abs(b.amount - payment.amount),
    );
    if (!closest) break;
    unpaid.splice(unpaid.indexOf(closest), 1);
    matches.set(closest, payment);
  }
  return matches;
}

function dueRuleOf(rows: BankTransaction[], shifts: readonly Shift[]): DueRule {
  let best = { rule: { day: LAST_DAY, shift: shifts[0] ?? "later" }, explained: -1, delay: 0 };
  for (const shift of shifts) {
    for (let day = LAST_DAY; day >= 1; day--) {
      const rule = { day, shift };
      const delays = rows.flatMap((row) => dueOf(row.date, rule)?.delay ?? []);
      const fit = { rule, explained: delays.length, delay: delays.reduce((a, b) => a + b, 0) };
      if (
        fit.explained > best.explained ||
        (fit.explained === best.explained && fit.delay < best.delay)
      ) {
        best = fit;
      }
    }
  }
  return best.rule;
}

// The month whose due date a payment on `date` pays, and how many days past
// that due date, in the direction of the shift, the payment posted.
function dueOf(date: IsoDate, rule: DueRule): { month: YearMonth; delay: number } | undefined {
  for (const offset of [-1, 0, 1]) {
    const month = addMonths(monthOf(date), offset);
    const due = dueDate(month, rule);
    const delay = rule.shift === "later" ? daysBetween(due, date) : daysBetween(date, due);
    if (0 <= delay && delay <= POSTING_TOLERANCE_DAYS) return { month, delay };
  }
  return undefined;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
