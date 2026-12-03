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
  type SeriesKind,
} from "./monthly-series.ts";

// A repayment is debited on its due date moved past a weekend, never before.
export const LOAN_SERIES: SeriesKind = { shifts: ["later"], advanceDays: 0 };

// A repayment expected to leave accountExternalId on `date`, repeating the
// payment of lastPaymentDate. amount is what leaves the bank.
export type LoanRepayment = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  date: IsoDate;
  amount: Yen;
  lastPaymentDate: IsoDate;
};

// The repayments expected from last month through `to`, by date. A loan
// payment is a non-transfer outflow whose categoryMinor names a loan (ローン).
// A series of them (see monthlySeries) is due on a date moved past a weekend,
// and may hold several loans due on the same day.
//
// The series' loans are the payments of the latest month with the most
// payments, and each later month owes the loans its payments did not match
// by amount, from last month on. A date already past is still owed, so it
// moves to today.
export function expectedLoanRepayments({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): LoanRepayment[] {
  const payments = transactions.filter(
    (row) => !row.isTransfer && row.amount < 0 && row.categoryMinor?.includes("ローン") === true,
  );
  return monthlySeries({ payments, today, kind: LOAN_SERIES })
    .flatMap((series) => seriesRepayments(series, today, to))
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
}

function seriesRepayments(series: MonthlySeries, today: IsoDate, to: IsoDate): LoanRepayment[] {
  const { accountExternalId, description, categoryMinor, rule, paidByMonth } = series;
  const loanCount = Math.max(...[...paidByMonth.values()].map((paid) => paid.length));
  const regular = regularPayments(series, loanCount);
  if (!regular) return [];
  const { month: loanMonth, payments: loans } = regular;

  const repayments: LoanRepayment[] = [];
  const lastMonth = addMonths(monthOf(today), -1);
  const start = loanMonth < lastMonth ? lastMonth : addMonths(loanMonth, 1);
  for (let month = start; month <= monthOf(to); month = addMonths(month, 1)) {
    const scheduled = dueDate(month, rule);
    const date = scheduled < today ? today : scheduled;
    if (to < date) continue;
    const paid = matchPayments(loans, paidByMonth.get(month) ?? []);
    for (const loan of loans.filter((row) => !paid.has(row))) {
      repayments.push({
        accountExternalId,
        description,
        categoryMinor,
        date,
        amount: v.parse(yenSchema, -loan.amount),
        lastPaymentDate: loan.date,
      });
    }
  }
  return repayments;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
