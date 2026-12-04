import * as v from "valibot";
import { yenSchema, type AccountType, type IsoDate, type Yen, type YearMonth } from "../types.ts";
import {
  addDays,
  addMonths,
  dayInMonth,
  daysBetween,
  monthOf,
  monthsBetween,
  nextWeekday,
  previousWeekday,
} from "./calendar.ts";

// A transaction of a bank account. An outflow is negative. counterpart is
// the other side of a transfer, when it names a known account.
export type BankTransaction = {
  externalId: string;
  accountExternalId: string;
  date: IsoDate;
  amount: Yen;
  categoryMajor: string;
  categoryMinor: string | null;
  description: string;
  isTransfer: boolean;
  counterpart: { externalId: string; type: AccountType } | null;
};

// The payments a series made in the due months it paid, which an expected
// payment repeats: how many months, the first and last payment, the least
// and most a payment moved, and the payments themselves by externalId, in
// the order they posted.
export type SeriesHistory = {
  months: number;
  first: IsoDate;
  last: IsoDate;
  least: Yen;
  most: Yen;
  payments: string[];
};

// Where a due date on a Saturday or Sunday moves: to the Monday after, as a
// bank debit does, or to the Friday before, as a salary does.
export type Shift = "later" | "earlier";

// A due date in every month: `day` (LAST_DAY for 末日), moved off a weekend
// toward `shift`.
export type DueRule = { day: number; shift: Shift };

// How a kind of payment falls due:
//
// - shifts: the shifts its due dates may take.
// - advanceDays: how many days before a due date a payment may post in
//   advance of it, as a salary paid before the year-end or Golden Week
//   holidays.
// - lateDays: how many days after a due date a payment may post late, as a
//   bill debited again (再振替) after its debit failed. It must be more than
//   POSTING_TOLERANCE_DAYS to add any. A due month that holds no payment
//   joins the history only once that many days have passed.
// - period: the months from one due month to the next, 1 for monthly and 2
//   for every other month.
// - paidMonths: how many of the history months must hold a payment.
// - onTimeMonths: how many due months, from the earliest month monthlySeries
//   reads through this month, must hold a payment that posted on time, so a
//   payment in advance or a late one fills a month but does not make a
//   series.
export type SeriesKind = {
  shifts: readonly Shift[];
  advanceDays: number;
  lateDays: number;
  period: 1 | 2;
  paidMonths: number;
  onTimeMonths: number;
};

// Payments with the same account, description and categoryMinor that pay
// on the due months of their period. paidByMonth holds the payments of each
// due month they pay, which need not be the month they posted in, and
// unexplained the payments that pay no due month. history holds the latest
// HISTORY_DUE_MONTHS due months before this month whose payments can no
// longer be late, latest first, and regularCount how many payments a month
// holds in at least the kind's paidMonths of them, at least 1.
export type MonthlySeries = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  rule: DueRule;
  period: 1 | 2;
  history: YearMonth[];
  paidByMonth: Map<YearMonth, BankTransaction[]>;
  unexplained: BankTransaction[];
  regularCount: number;
};

const HISTORY_DUE_MONTHS = 3;
// A day of the month that names the last day (末日) of every month, since
// dayInMonth moves it to the last day of a shorter month.
const LAST_DAY = 31;
// A payment may post up to this many days past its due date, in the
// direction of its shift, as around public holidays or the year-end bank
// holidays (12/31 to 1/3), which move a Thursday 12/31 debit to Monday 1/4.
const POSTING_TOLERANCE_DAYS = 4;

// The months before today's that monthlySeries reads for `kind`, latest
// first: those that may hold its history months and the months between, and
// one more for a kind whose payments may come late, since last month's may
// still come.
function windowMonths(today: IsoDate, kind: SeriesKind): YearMonth[] {
  const months = HISTORY_DUE_MONTHS * kind.period + (kind.lateDays > 0 ? 1 : 0);
  return Array.from({ length: months }, (_, i) => addMonths(monthOf(today), -(i + 1)));
}

// The earliest transaction monthlySeries reads for `kind`: the first day of
// the earliest month of its window, less the days a payment due then may
// post before it.
export function seriesHistoryStart(today: IsoDate, kind: SeriesKind): IsoDate {
  const early = Math.max(
    kind.advanceDays,
    kind.shifts.includes("earlier") ? POSTING_TOLERANCE_DAYS : 0,
  );
  const [earliest = monthOf(today)] = windowMonths(today, kind).slice(-1);
  return addDays(dayInMonth(earliest, 1), -early);
}

// Whether `month` is a due month of the series.
export function isDueMonth(series: MonthlySeries, month: YearMonth): boolean {
  const [latest = month] = series.history;
  return monthsBetween(latest, month) % series.period === 0;
}

// The series among `payments` that pay on the due months of the kind's
// period. Each series is due on the
// rule, among the days of the month and the kind's shifts, whose due dates
// explain the most payments. A payment is explained when it posts on a due
// date or up to POSTING_TOLERANCE_DAYS past it in the direction of the shift,
// and it pays the month of the due date it explains. Ties go to the rule
// whose payments came least far from their due dates, then to the shift
// listed first, then to the later day, so payments on the 30th of 30-day
// months make a 末日 series.
//
// A payment no due date explains, posted up to advanceDays before a due date
// or up to lateDays after it, pays that due date's month when no payment came
// on time for it: it came in advance or late instead. A payment explained on
// time is never taken as an advance or a late one.
//
// A series due every other month pays only in alternating months: its due
// months are those of its latest paid month before this month, one or two
// months back, and a payment in any month between leaves no series.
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
      const month = offScheduleMonthOf(row.date, rule, kind);
      if (month && !paidOnTime.has(month)) {
        paidByMonth.set(month, [...(paidByMonth.get(month) ?? []), row]);
      } else {
        unexplained.push(row);
      }
    }
    const window = windowMonths(today, kind);
    const [lastMonth = monthOf(today)] = window;
    const latest =
      window.slice(0, kind.period).find((month) => paidByMonth.has(month)) ?? lastMonth;
    const due = (month: YearMonth) => monthsBetween(latest, month) % kind.period === 0;
    if (![...paidByMonth.keys()].every(due)) return [];
    const settled = (month: YearMonth) =>
      kind.lateDays === 0 ||
      paidByMonth.has(month) ||
      addDays(dueDate(month, rule), kind.lateDays) < today;
    const history = window.filter(due).filter(settled).slice(0, HISTORY_DUE_MONTHS);
    const [earliest = lastMonth] = window.slice(-1);
    const onTime = [...paidOnTime].filter((month) => earliest <= month && month <= monthOf(today));
    if (onTime.length < kind.onTimeMonths) return [];
    const regularCount =
      history.map((month) => paidByMonth.get(month)?.length ?? 0).toSorted((a, b) => b - a)[
        kind.paidMonths - 1
      ] ?? 0;
    if (regularCount === 0) return [];
    const { accountExternalId, description, categoryMinor } = first;
    return [
      {
        accountExternalId,
        description,
        categoryMinor,
        rule,
        period: kind.period,
        history,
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

// A regular payment is expected at the least, signed, of what it and the
// payments matched to it by amount paid in the series' latest AMOUNT_MONTHS
// due months: an inflow at its smallest and an outflow at its largest, the
// side a forecast errs on.
const AMOUNT_MONTHS = 3;

export function cautiousAmounts(
  series: MonthlySeries,
  regular: BankTransaction[],
): Map<BankTransaction, Yen> {
  const { paidByMonth } = series;
  const latestMatches = [...paidByMonth.keys()]
    .toSorted(compare)
    .slice(-AMOUNT_MONTHS)
    .flatMap((month) => [...matchPayments(regular, paidByMonth.get(month) ?? [])]);
  return new Map(
    regular.map((row) => [
      row,
      v.parse(
        yenSchema,
        Math.min(
          row.amount,
          ...latestMatches.flatMap(([matched, payment]) => (matched === row ? payment.amount : [])),
        ),
      ),
    ]),
  );
}

export function seriesHistory(series: MonthlySeries): SeriesHistory {
  const paid = [...series.paidByMonth.values()].flat().toSorted((a, b) => compare(a.date, b.date));
  const sizes = paid.map((row) => Math.abs(row.amount));
  const first = paid[0]?.date;
  const last = paid.at(-1)?.date;
  // monthlySeries keeps only series with a paid month.
  if (!first || !last) throw new Error("a series without payments");
  return {
    months: series.paidByMonth.size,
    first,
    last,
    least: v.parse(yenSchema, Math.min(...sizes)),
    most: v.parse(yenSchema, Math.max(...sizes)),
    payments: paid.map((row) => row.externalId),
  };
}

// In the history months, a series' payments each moved about the same
// amount: its largest payment at most this many times its least, as a
// salary that varies with overtime or a utility bill that varies with the
// season does.
export const AMOUNT_SPREAD = 1.5;

// Whether a series pays like a salary or a bill. In the history months, at
// most one of its payments may be missing from or fall outside the
// regularCount payments a due month holds, as a bonus with the salary's
// description does. Payments that come one to several times a month on
// varying days fail this. A series due every other month counts the
// payments no due month explains in the months between too.
export function paysRegularly(series: MonthlySeries, today: IsoDate): boolean {
  const { paidByMonth, unexplained, regularCount, history } = series;
  const missing = history.map((month) =>
    Math.abs((paidByMonth.get(month)?.length ?? 0) - regularCount),
  );
  const lastMonth = addMonths(monthOf(today), -1);
  const [earliest = lastMonth] = history.slice(-1);
  const stray = unexplained.filter((row) => {
    const month = monthOf(row.date);
    return earliest <= month && month <= lastMonth;
  }).length;
  return missing.reduce((a, b) => a + b, 0) + stray <= 1;
}

// Whether each of the regularCount payments moved about the same amount in
// the history months, its largest at most AMOUNT_SPREAD times its least. In
// each history month, the regular payment and payment closest in amount pair
// first, then the closest of the rest, so a bonus paid with the salary is
// left out.
export function paysSteadily(series: MonthlySeries): boolean {
  const regular = regularPayments(series, series.regularCount)?.payments ?? [];
  const sizes = new Map(regular.map((row) => [row, [] as number[]]));
  for (const month of series.history) {
    const pairs = regular
      .flatMap((row) => (series.paidByMonth.get(month) ?? []).map((payment) => ({ row, payment })))
      .toSorted(
        (a, b) =>
          Math.abs(a.payment.amount - a.row.amount) - Math.abs(b.payment.amount - b.row.amount),
      );
    const paired = new Set<BankTransaction>();
    for (const { row, payment } of pairs) {
      if (paired.has(row) || paired.has(payment)) continue;
      paired.add(row).add(payment);
      sizes.get(row)?.push(Math.abs(payment.amount));
    }
  }
  return [...sizes.values()].every(
    (paid) => Math.max(...paid) <= AMOUNT_SPREAD * Math.min(...paid),
  );
}

// The least a projected income or periodic flow moves. A flow smaller than
// this, as a deposit's interest, hardly matters for cash, so the forecast
// leaves it out.
export const MIN_PROJECTED_YEN = 1_000;

// Whether a transaction is interest a bank paid (利息, 利子), which the
// forecast never projects as an income. Interest the user pays is an outflow
// like any other.
export function isInterest(row: BankTransaction): boolean {
  if (row.amount <= 0) return false;
  return row.categoryMinor?.includes("利息") === true || /利息|利子/.test(row.description);
}

// Whether every payment of the history months moved the same amount, as a
// standing transfer does.
export function paysFixed(series: MonthlySeries): boolean {
  const amounts = series.history.flatMap((month) =>
    (series.paidByMonth.get(month) ?? []).map((row) => row.amount),
  );
  return new Set(amounts).size === 1;
}

// Whether a series paid for its latest due month before this month, or for
// this month, so one that stopped is left out.
export function paysStill(series: MonthlySeries, today: IsoDate): boolean {
  return [...series.history.slice(0, 1), monthOf(today)].some((month) =>
    series.paidByMonth.has(month),
  );
}

// The rule, among the days of the month and `shifts`, whose due dates
// explain the most of `rows`, with ties broken as monthlySeries says.
export function dueRuleOf(rows: { date: IsoDate }[], shifts: readonly Shift[]): DueRule {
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
export function dueOf(
  date: IsoDate,
  rule: DueRule,
): { month: YearMonth; delay: number } | undefined {
  for (const offset of [-1, 0, 1]) {
    const month = addMonths(monthOf(date), offset);
    const due = dueDate(month, rule);
    const delay = rule.shift === "later" ? daysBetween(due, date) : daysBetween(date, due);
    if (0 <= delay && delay <= POSTING_TOLERANCE_DAYS) return { month, delay };
  }
  return undefined;
}

// The month whose due date comes 1 to the kind's advanceDays days after
// `date`, or 1 to its lateDays days before it.
function offScheduleMonthOf(date: IsoDate, rule: DueRule, kind: SeriesKind): YearMonth | undefined {
  return [-1, 0, 1]
    .map((offset) => addMonths(monthOf(date), offset))
    .find((month) => {
      const days = daysBetween(date, dueDate(month, rule));
      return (0 < days && days <= kind.advanceDays) || (0 < -days && -days <= kind.lateDays);
    });
}

// The month a payment on `date` pays for the series: the month of a due
// date it posted on time for, else the month it came in advance of or late
// for (see monthlySeries).
export function dueMonthOf(
  series: MonthlySeries,
  date: IsoDate,
  kind: SeriesKind,
): YearMonth | undefined {
  return dueOf(date, series.rule)?.month ?? offScheduleMonthOf(date, series.rule, kind);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
