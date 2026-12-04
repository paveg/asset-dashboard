import * as v from "valibot";
import { yenSchema, type IsoDate, type YearMonth, type Yen } from "../types.ts";
import { addDays, addMonths, dayInMonth, monthOf } from "./calendar.ts";
import {
  cautiousAmounts,
  dueDate,
  dueMonthOf,
  isDueMonth,
  isInterest,
  matchPayments,
  MIN_PROJECTED_YEN,
  monthlySeries,
  paysRegularly,
  paysSteadily,
  paysStill,
  regularPayments,
  seriesHistory,
  type BankTransaction,
  type MonthlySeries,
  type SeriesHistory,
  type SeriesKind,
} from "./monthly-series.ts";
import { ownMoves } from "./own-moves.ts";

// An income expected to reach accountExternalId on `date`. amount is what
// arrives, and history the payments it repeats. A salary expected in a month
// of the year it pays far less in every year (see seasonalPay) has dips,
// what it paid in that month of the past years.
export type ExpectedIncome = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  date: IsoDate;
  amount: Yen;
  history: SeriesHistory;
  dips?: PaidMonth[];
};

export type PaidMonth = { month: YearMonth; amount: Yen };

// MoneyForward's income category, and its minors that do not recur.
export const INCOME_MAJOR = "収入";
const IRREGULAR_MINORS: ReadonlySet<string> = new Set(["一時所得", "不明な入金"]);
// MoneyForward's own category for wages. A salary swings with overtime,
// allowances and deductions, so it need not pay steadily (see paysSteadily),
// which only screens out inflows that merely look monthly. It is still
// expected at its least (see cautiousAmounts).
export const SALARY_MINOR = "給与";
// A salary may be paid up to 10 days early, before the year-end or Golden
// Week holidays.
export const INCOME_SERIES: SeriesKind = {
  shifts: ["earlier", "later"],
  advanceDays: 10,
  lateDays: 0,
  period: 1,
  paidMonths: 2,
  onTimeMonths: 0,
};

// An income is a non-transfer inflow in MoneyForward's income category,
// except one-off and unknown inflows, and interest (see isInterest).
export function isIncome(row: BankTransaction): boolean {
  return (
    !row.isTransfer &&
    row.amount > 0 &&
    row.categoryMajor === INCOME_MAJOR &&
    row.categoryMinor !== null &&
    !IRREGULAR_MINORS.has(row.categoryMinor) &&
    !isInterest(row)
  );
}

// The incomes expected from today through `to`, by date. A series of incomes
// (see monthlySeries) is due on a date moved off a weekend, before it or
// after it, whichever explains the most payments, and before it on a tie.
// A series is expected only while it pays regularly, steadily and still
// (see monthly-series.ts), so inflows that come one to several times a month
// on varying days and in varying amounts, and an income that stopped, are
// not expected. An inflow that is the user's own move from another of their
// banks (see ownMoves) is not an income. A salary that pays far less in the
// same month every year is expected at its seasonal amounts (see
// seasonalPay). An income under MIN_PROJECTED_YEN is not expected.
export function expectedIncomes({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): ExpectedIncome[] {
  const moves = ownMoves(transactions).rows;
  const payments = transactions.filter((row) => isIncome(row) && !moves.has(row));
  return monthlySeries({ payments, today, kind: INCOME_SERIES })
    .filter((series) => paysLikeIncome(series, today))
    .flatMap((series) => {
      const { accountExternalId, description, categoryMinor } = series;
      const seasonal = seasonalPay(series, payments, today);
      const history = seasonal?.history ?? seriesHistory(series);
      return expectedInflows(series, today, to)
        .map(({ month, date, amount }) => ({ date, ...(seasonal?.payIn(month) ?? { amount }) }))
        .filter(({ amount }) => amount >= MIN_PROJECTED_YEN)
        .map(({ date, amount, dips }): ExpectedIncome => ({
          accountExternalId,
          description,
          categoryMinor,
          date,
          amount,
          history,
          ...(dips && { dips }),
        }));
    })
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
}

export function paysLikeIncome(series: MonthlySeries, today: IsoDate): boolean {
  return (
    paysRegularly(series, today) &&
    (series.categoryMinor === SALARY_MINOR || paysSteadily(series)) &&
    paysStill(series, today)
  );
}

// What a series of inflows is expected to bring from today through `to`, by
// the due month each pays. Each inflow leans low, since money expected but
// never arriving is the worse mistake. A series pays its regularCount
// inflows a due month (see MonthlySeries), so a bonus month adds none, each
// at its cautious amount (see cautiousAmounts). A due month owes the inflows
// its payments did not match by amount, and a due date already past without
// one owes nothing.
export function expectedInflows(
  series: MonthlySeries,
  today: IsoDate,
  to: IsoDate,
): { month: YearMonth; date: IsoDate; amount: Yen }[] {
  const { rule, paidByMonth } = series;
  const inflows = regularPayments(series, series.regularCount)?.payments ?? [];
  const amounts = cautiousAmounts(series, inflows);

  const expected: { month: YearMonth; date: IsoDate; amount: Yen }[] = [];
  // A due date moved before a weekend may fall in the month before.
  for (
    let month = monthOf(today);
    month <= addMonths(monthOf(to), 1);
    month = addMonths(month, 1)
  ) {
    const date = dueDate(month, rule);
    if (date < today || to < date || !isDueMonth(series, month)) continue;
    const paid = matchPayments(inflows, paidByMonth.get(month) ?? []);
    for (const inflow of inflows.filter((row) => !paid.has(row))) {
      expected.push({ month, date, amount: amounts.get(inflow) ?? inflow.amount });
    }
  }
  return expected;
}

// A salary may pay far less in the same month every year, as when the tax on
// vested restricted stock comes out of one month's pay. The three months
// monthlySeries reads cannot show that, so seasonalPay reads the salary's
// payments of the SALARY_HISTORY_MONTHS before this month too.
const SALARY_HISTORY_MONTHS = 24;
// A month's pay is a dip when it is under this share of the median month's.
const DIP_SHARE = 0.7;
// A salary is typically the least it paid in this many of its latest months
// outside its dip months.
const TYPICAL_MONTHS = 3;

// The earliest transaction seasonalPay reads: the first day of its earliest
// month, less the days a salary may come in advance.
export function salaryHistoryStart(today: IsoDate): IsoDate {
  const earliest = addMonths(monthOf(today), -SALARY_HISTORY_MONTHS);
  return addDays(dayInMonth(earliest, 1), -INCOME_SERIES.advanceDays);
}

// What a salary pays in a due month, when it dips in some month of the year
// every year. Its months are the SALARY_HISTORY_MONTHS before this month and
// this month, each holding the payments it was paid by (see dueMonthOf). A
// month holding more than one, as a bonus paid with the salary, is left out,
// since which of them is the salary is unclear. A month of the year dips
// every year when the salary paid it in two or more years and each was a dip
// (see DIP_SHARE). So a dip seen in one year only, or in one year but not
// another, makes no season, and such a salary is expected as any income is,
// at the least of its latest months, the dip included.
//
// A salary that dips every year is expected at its typical amount, the least
// of its latest TYPICAL_MONTHS months outside its dip months, and in a dip
// month at its typical amount times the deepest share of the median month
// that month of the year paid. history holds the payments the typical amount
// comes from.
//
// A series that pays more than one income a month, or is no salary, has no
// seasonal pay.
function seasonalPay(
  series: MonthlySeries,
  payments: BankTransaction[],
  today: IsoDate,
):
  | { history: SeriesHistory; payIn: (month: YearMonth) => { amount: Yen; dips?: PaidMonth[] } }
  | undefined {
  if (series.categoryMinor !== SALARY_MINOR || series.regularCount !== 1) return undefined;
  const earliest = addMonths(monthOf(today), -SALARY_HISTORY_MONTHS);
  const start = salaryHistoryStart(today);
  const byMonth = Map.groupBy(
    payments.filter(
      (row) =>
        start <= row.date &&
        row.accountExternalId === series.accountExternalId &&
        row.description === series.description &&
        row.categoryMinor === series.categoryMinor,
    ),
    (row) => dueMonthOf(series, row.date, INCOME_SERIES),
  );
  const paid = [...byMonth].flatMap(([month, [row, ...rest]]): PaidMonth[] =>
    month && earliest <= month && row && rest.length === 0 ? [{ month, amount: row.amount }] : [],
  );
  const sorted = paid.map(({ amount }) => amount).toSorted((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
  const dipMonths = new Map(
    [...Map.groupBy(paid, ({ month }) => monthOfYear(month))].filter(
      ([, months]) =>
        months.length >= 2 && months.every(({ amount }) => amount < DIP_SHARE * median),
    ),
  );
  const latest = paid
    .filter(({ month }) => !dipMonths.has(monthOfYear(month)))
    .toSorted((a, b) => compare(b.month, a.month))
    .slice(0, TYPICAL_MONTHS);
  if (dipMonths.size === 0 || latest.length === 0) return undefined;
  const typical = Math.min(...latest.map(({ amount }) => amount));
  return {
    history: seriesHistory({
      ...series,
      paidByMonth: new Map<YearMonth, BankTransaction[]>(
        latest.map(({ month }) => [month, byMonth.get(month) ?? []]),
      ),
    }),
    payIn: (month) => {
      const dips = dipMonths.get(monthOfYear(month));
      if (!dips) return { amount: v.parse(yenSchema, typical) };
      const deepest = Math.min(...dips.map(({ amount }) => amount));
      return {
        amount: v.parse(yenSchema, Math.floor((typical * deepest) / median)),
        dips: dips.toSorted((a, b) => compare(a.month, b.month)),
      };
    },
  };
}

// "11" for "2026-11".
function monthOfYear(month: YearMonth): string {
  return month.slice(5);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
