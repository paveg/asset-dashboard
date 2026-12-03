// expectedIncomes as main had it at 63ef311, before the series gates moved
// onto monthly-series.ts. income.test.ts checks that the two agree.
import * as v from "valibot";
import { yenSchema, type IsoDate, type Yen } from "../../types.ts";
import { addMonths, monthOf } from "../calendar.ts";
import {
  dueDate,
  matchPayments,
  monthlySeries,
  historyMonths,
  regularPayments,
  type BankTransaction,
  type MonthlySeries,
  type SeriesKind,
} from "./monthly-series-main.ts";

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
// In the history months, an income's largest payment is at most this many
// times its least, as a salary that varies with overtime is.
const AMOUNT_SPREAD = 1.5;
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
// before this one, at most one of its payments may be missing from or fall
// outside the regularCount payments a due month holds, as a bonus with the
// salary's description does. Each of its incomes paid about the same amount
// in those months, its largest payment at most AMOUNT_SPREAD times its
// least. Inflows that come one to several times a month on varying days and
// in varying amounts fail these. And it paid for last month or this month,
// so an income that stopped is not expected.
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
    .filter(
      (series) =>
        paysRegularly(series, today) && paysSteadily(series, today) && paysStill(series, today),
    )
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
      Math.abs((paidByMonth.get(month)?.length ?? 0) - regularCount) +
      unexplained.filter((row) => monthOf(row.date) === month).length,
  );
  return irregular.reduce((a, b) => a + b, 0) <= 1;
}

// In each history month, the income and payment closest in amount pair
// first, then the closest of the rest, so a bonus paid with the salary is
// left out.
function paysSteadily(series: MonthlySeries, today: IsoDate): boolean {
  const incomes = regularPayments(series, series.regularCount)?.payments ?? [];
  const amounts = new Map(incomes.map((income) => [income, [] as number[]]));
  for (const month of historyMonths(today)) {
    const pairs = incomes
      .flatMap((income) =>
        (series.paidByMonth.get(month) ?? []).map((payment) => ({ income, payment })),
      )
      .toSorted(
        (a, b) =>
          Math.abs(a.payment.amount - a.income.amount) -
          Math.abs(b.payment.amount - b.income.amount),
      );
    const paired = new Set<BankTransaction>();
    for (const { income, payment } of pairs) {
      if (paired.has(income) || paired.has(payment)) continue;
      paired.add(income).add(payment);
      amounts.get(income)?.push(payment.amount);
    }
  }
  return [...amounts.values()].every(
    (paid) => Math.max(...paid) <= AMOUNT_SPREAD * Math.min(...paid),
  );
}

function paysStill(series: MonthlySeries, today: IsoDate): boolean {
  const thisMonth = monthOf(today);
  return [addMonths(thisMonth, -1), thisMonth].some((month) => series.paidByMonth.has(month));
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
