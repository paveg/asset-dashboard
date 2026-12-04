import { type IsoDate, type Yen } from "../types.ts";
import { addMonths, monthOf } from "./calendar.ts";
import {
  cautiousAmounts,
  dueDate,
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
// arrives, and history the payments it repeats.
export type ExpectedIncome = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  date: IsoDate;
  amount: Yen;
  history: SeriesHistory;
};

// MoneyForward's income category, and its minors that do not recur.
export const INCOME_MAJOR = "収入";
const IRREGULAR_MINORS: ReadonlySet<string> = new Set(["一時所得", "不明な入金"]);
// MoneyForward's own category for wages. A salary swings with overtime,
// allowances and deductions, so it need not pay steadily (see paysSteadily),
// which only screens out inflows that merely look monthly. It is still
// expected at its least (see cautiousAmounts).
const SALARY_MINOR = "給与";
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
// banks (see ownMoves) is not an income. An income under MIN_PROJECTED_YEN
// is not expected.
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
      const history = seriesHistory(series);
      return expectedInflows(series, today, to)
        .filter(({ amount }) => amount >= MIN_PROJECTED_YEN)
        .map(({ date, amount }): ExpectedIncome => ({
          accountExternalId,
          description,
          categoryMinor,
          date,
          amount,
          history,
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

// What a series of inflows is expected to bring from today through `to`.
// Each inflow leans low, since money expected but never arriving is the
// worse mistake. A series pays its regularCount inflows a due month (see
// MonthlySeries), so a bonus month adds none, each at its cautious amount
// (see cautiousAmounts). A due month owes the inflows its
// payments did not match by amount, and a due date already past without one
// owes nothing.
export function expectedInflows(
  series: MonthlySeries,
  today: IsoDate,
  to: IsoDate,
): { date: IsoDate; amount: Yen }[] {
  const { rule, paidByMonth } = series;
  const inflows = regularPayments(series, series.regularCount)?.payments ?? [];
  const amounts = cautiousAmounts(series, inflows);

  const expected: { date: IsoDate; amount: Yen }[] = [];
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
      expected.push({ date, amount: amounts.get(inflow) ?? inflow.amount });
    }
  }
  return expected;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
