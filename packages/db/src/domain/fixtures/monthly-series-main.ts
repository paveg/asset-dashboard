// monthly-series.ts as main had it at 63ef311, which income-main.ts reads.
import { type IsoDate, type Yen, type YearMonth } from "../../types.ts";
import {
  addDays,
  addMonths,
  dayInMonth,
  daysBetween,
  monthOf,
  nextWeekday,
  previousWeekday,
} from "../calendar.ts";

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

// How a kind of payment falls due: the shifts its due dates may take, and
// how many days before a due date a payment may post in advance of it, as a
// salary paid before the year-end or Golden Week holidays.
export type SeriesKind = { shifts: readonly Shift[]; advanceDays: number };

// Payments with the same account, description and categoryMinor that pay
// monthly. paidByMonth holds the payments of each due month they pay, which
// need not be the month they posted in, and unexplained the payments that pay
// no due month. regularCount is how many payments a month holds in at least
// MIN_PAID_MONTHS of the historyMonths, and is at least 1.
export type MonthlySeries = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  rule: DueRule;
  paidByMonth: Map<YearMonth, BankTransaction[]>;
  unexplained: BankTransaction[];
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

// The months before today's that decide whether a series pays monthly.
export function historyMonths(today: IsoDate): YearMonth[] {
  return Array.from({ length: HISTORY_MONTHS }, (_, i) => addMonths(monthOf(today), -(i + 1)));
}

// The earliest transaction monthlySeries reads for `kind`: the first day of
// the earliest history month, less the days a payment due then may post
// before it.
export function seriesHistoryStart(today: IsoDate, kind: SeriesKind): IsoDate {
  const early = Math.max(
    kind.advanceDays,
    kind.shifts.includes("earlier") ? POSTING_TOLERANCE_DAYS : 0,
  );
  return addDays(dayInMonth(addMonths(monthOf(today), -HISTORY_MONTHS), 1), -early);
}

// The series among `payments` that pay monthly. Each series is due on the
// rule, among the days of the month and the kind's shifts, whose due dates
// explain the most payments. A payment is explained when it posts on a due
// date or up to POSTING_TOLERANCE_DAYS past it in the direction of the shift,
// and it pays the month of the due date it explains. Ties go to the rule
// whose payments came least far from their due dates, then to the shift
// listed first, then to the later day, so payments on the 30th of 30-day
// months make a 末日 series.
//
// A payment no due date explains, posted up to advanceDays before a due date,
// pays that due date's month when no payment came on time for it: it came in
// advance instead. A payment explained on time is never taken as an advance.
export function monthlySeries({
  payments,
  today,
  kind,
}: {
  payments: BankTransaction[];
  today: IsoDate;
  kind: SeriesKind;
}): MonthlySeries[] {
  const historyStart = seriesHistoryStart(today, kind);
  const recent = payments
    .filter((row) => historyStart <= row.date)
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
  const groups = Map.groupBy(recent, (row) =>
    JSON.stringify([row.accountExternalId, row.description, row.categoryMinor]),
  );

  return [...groups.values()].flatMap((rows): MonthlySeries[] => {
    const [first] = rows;
    if (!first?.categoryMinor) return [];
    const rule = dueRuleOf(rows, kind.shifts);
    const paidByMonth = new Map<YearMonth, BankTransaction[]>();
    const offSchedule: BankTransaction[] = [];
    for (const row of rows) {
      const month = dueOf(row.date, rule)?.month;
      if (month) paidByMonth.set(month, [...(paidByMonth.get(month) ?? []), row]);
      else offSchedule.push(row);
    }
    const paidOnTime = new Set(paidByMonth.keys());
    const unexplained: BankTransaction[] = [];
    for (const row of offSchedule) {
      const month = advanceOf(row.date, rule, kind.advanceDays);
      if (month && !paidOnTime.has(month)) {
        paidByMonth.set(month, [...(paidByMonth.get(month) ?? []), row]);
      } else {
        unexplained.push(row);
      }
    }
    const regularCount =
      historyMonths(today)
        .map((month) => paidByMonth.get(month)?.length ?? 0)
        .toSorted((a, b) => b - a)[MIN_PAID_MONTHS - 1] ?? 0;
    if (regularCount === 0) return [];
    const { accountExternalId, description, categoryMinor } = first;
    return [
      {
        accountExternalId,
        description,
        categoryMinor,
        rule,
        paidByMonth,
        unexplained,
        regularCount,
      },
    ];
  });
}

export function dueDate(month: YearMonth, rule: DueRule): IsoDate {
  const date = dayInMonth(month, rule.day);
  return rule.shift === "later" ? nextWeekday(date) : previousWeekday(date);
}

// The latest month that holds at least `count` payments, and its `count`
// payments smallest in size, in the order they posted: one per loan or
// income the series pays.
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
  const smallest = new Set(
    paid.toSorted((a, b) => Math.abs(a.amount) - Math.abs(b.amount)).slice(0, count),
  );
  return { month, payments: paid.filter((row) => smallest.has(row)) };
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

// The month whose due date comes 1 to advanceDays days after `date`.
function advanceOf(date: IsoDate, rule: DueRule, advanceDays: number): YearMonth | undefined {
  return [0, 1]
    .map((offset) => addMonths(monthOf(date), offset))
    .find((month) => {
      const days = daysBetween(date, dueDate(month, rule));
      return 0 < days && days <= advanceDays;
    });
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
