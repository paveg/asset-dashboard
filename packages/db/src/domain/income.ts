import * as v from "valibot";
import { yenSchema, type IsoDate, type Yen } from "../types.ts";
import { addMonths, monthOf } from "./calendar.ts";
import {
  dueDate,
  matchPayments,
  monthlySeries,
  regularPayments,
  type BankTransaction,
  type MonthlySeries,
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

// The incomes expected from today through `to`, by date. An income is a
// non-transfer inflow in MoneyForward's income category, except one-off and
// unknown inflows. A series of them (see monthlySeries) is due on a date
// moved off a weekend, before it or after it, whichever explains the most
// payments, and before it on a tie.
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
  return monthlySeries({ payments, today, shifts: ["earlier", "later"] })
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

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
