import * as v from "valibot";
import { yenSchema, type IsoDate, type Yen } from "../types.ts";
import { addMonths, monthOf } from "./calendar.ts";
import {
  dueDate,
  matchPayments,
  monthlySeries,
  historyMonths,
  regularPayments,
  type BankTransaction,
  type MonthlySeries,
  type SeriesKind,
} from "./monthly-series.ts";

// An income expected to reach accountExternalId on `date`. amount is what
// arrives.
export type ExpectedIncome = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  date: IsoDate;
  amount: Yen;
};

// MoneyForward's income category, and its minors that do not recur.
const INCOME_MAJOR = "収入";
const IRREGULAR_MINORS: ReadonlySet<string> = new Set(["一時所得", "不明な入金"]);
// An income is the least it paid in this many of its latest due months.
const AMOUNT_MONTHS = 3;
// A salary may be paid up to 10 days early, before the year-end or Golden
// Week holidays.
export const INCOME_SERIES: SeriesKind = { shifts: ["earlier", "later"], advanceDays: 10 };

// The incomes expected from today through `to`, by date. An income is a
// non-transfer inflow in MoneyForward's income category, except one-off and
// unknown inflows. A series of them (see monthlySeries) is due on a date
// moved off a weekend, before it or after it, whichever explains the most
// payments, and before it on a tie.
//
// A series is expected only while it pays like a salary. In the three months
// before this one, at most one of its payments may fall outside the
// regularCount payments a due month holds, as a bonus with the salary's
// description does. Inflows that come several times a month on varying days
// fail this. And it paid for last month or this month, so an income that
// stopped is not expected.
//
// Each income leans low, since money expected but never arriving is the
// worse mistake. A series pays as many incomes a month as it paid in at
// least two of the three months before this one, so a bonus month adds
// none. Each is the least it paid in the latest AMOUNT_MONTHS due months.
// A month owes the incomes its payments did not match by amount, and a due
// date already past without one owes nothing.
export function expectedIncomes({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): ExpectedIncome[] {
  const payments = transactions.filter(
    (row) =>
      !row.isTransfer &&
      row.amount > 0 &&
      row.categoryMajor === INCOME_MAJOR &&
      row.categoryMinor !== null &&
      !IRREGULAR_MINORS.has(row.categoryMinor),
  );
  return monthlySeries({ payments, today, kind: INCOME_SERIES })
    .filter((series) => paysRegularly(series, today) && paysStill(series, today))
    .flatMap((series) => seriesIncomes(series, today, to))
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
}

function seriesIncomes(series: MonthlySeries, today: IsoDate, to: IsoDate): ExpectedIncome[] {
  const { accountExternalId, description, categoryMinor, rule, paidByMonth } = series;
  const incomes = regularPayments(series, series.regularCount)?.payments ?? [];
  const latestMatches = [...paidByMonth.keys()]
    .toSorted(compare)
    .slice(-AMOUNT_MONTHS)
    .flatMap((month) => [...matchPayments(incomes, paidByMonth.get(month) ?? [])]);
  const amountOf = (income: BankTransaction) =>
    v.parse(
      yenSchema,
      Math.min(
        income.amount,
        ...latestMatches.flatMap(([matched, payment]) =>
          matched === income ? payment.amount : [],
        ),
      ),
    );

  const expected: ExpectedIncome[] = [];
  // A due date moved before a weekend may fall in the month before.
  for (
    let month = monthOf(today);
    month <= addMonths(monthOf(to), 1);
    month = addMonths(month, 1)
  ) {
    const date = dueDate(month, rule);
    if (date < today || to < date) continue;
    const paid = matchPayments(incomes, paidByMonth.get(month) ?? []);
    for (const income of incomes.filter((row) => !paid.has(row))) {
      expected.push({
        accountExternalId,
        description,
        categoryMinor,
        date,
        amount: amountOf(income),
      });
    }
  }
  return expected;
}

function paysRegularly(series: MonthlySeries, today: IsoDate): boolean {
  const { paidByMonth, unexplained, regularCount } = series;
  const irregular = historyMonths(today).map(
    (month) =>
      Math.max((paidByMonth.get(month)?.length ?? 0) - regularCount, 0) +
      unexplained.filter((row) => monthOf(row.date) === month).length,
  );
  return irregular.reduce((a, b) => a + b, 0) <= 1;
}

function paysStill(series: MonthlySeries, today: IsoDate): boolean {
  const thisMonth = monthOf(today);
  return [addMonths(thisMonth, -1), thisMonth].some((month) => series.paidByMonth.has(month));
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
