import * as v from "valibot";
import { yenSchema, type IsoDate, type Yen } from "../types.ts";
import { addMonths, dayInMonth, monthOf, nextWeekday } from "./calendar.ts";

// A transaction of a bank account. An outflow is negative.
export type BankTransaction = {
  accountExternalId: string;
  date: IsoDate;
  amount: Yen;
  categoryMinor: string | null;
  description: string;
  isTransfer: boolean;
};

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

// The months before today's month that decide whether a loan repays monthly.
const HISTORY_MONTHS = 3;
const MIN_PAID_MONTHS = 2;

// The earliest transaction expectedLoanRepayments reads.
export function loanHistoryStart(today: IsoDate): IsoDate {
  return dayInMonth(addMonths(monthOf(today), -HISTORY_MONTHS), 1);
}

// The repayments expected from today's month through `to`. A loan payment is
// a non-transfer outflow whose categoryMinor names a loan (ローン). Payments
// with the same account, description and categoryMinor form a series, and a
// series repays monthly when it paid in at least two of the three months
// before today's month. A month the series already paid in expects nothing
// more. Otherwise the series pays the amount of its latest payment on the
// earliest day of the month among its payments since loanHistoryStart, moved
// past a weekend. A date already past is still owed, so it moves to today.
export function expectedLoanRepayments({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): LoanRepayment[] {
  const thisMonth = monthOf(today);
  const historyStart = loanHistoryStart(today);
  const payments = transactions
    .filter(
      (row) =>
        !row.isTransfer &&
        row.amount < 0 &&
        row.categoryMinor?.includes("ローン") === true &&
        historyStart <= row.date,
    )
    .toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const series = Map.groupBy(payments, (row) =>
    JSON.stringify([row.accountExternalId, row.description, row.categoryMinor]),
  );

  return [...series.values()].flatMap((rows) => {
    const latest = rows.at(-1);
    if (!latest?.categoryMinor) return [];
    const paidMonths = new Set(rows.map((row) => monthOf(row.date)));
    const recentlyPaid = Array.from({ length: HISTORY_MONTHS }, (_, i) =>
      addMonths(thisMonth, -(i + 1)),
    ).filter((month) => paidMonths.has(month)).length;
    if (recentlyPaid < MIN_PAID_MONTHS) return [];

    const nominalDay = Math.min(...rows.map((row) => Number(row.date.slice(8, 10))));
    const repayments: LoanRepayment[] = [];
    for (let month = thisMonth; month <= monthOf(to); month = addMonths(month, 1)) {
      if (paidMonths.has(month)) continue;
      const scheduled = nextWeekday(dayInMonth(month, nominalDay));
      const date = scheduled < today ? today : scheduled;
      if (to < date) continue;
      repayments.push({
        accountExternalId: latest.accountExternalId,
        description: latest.description,
        categoryMinor: latest.categoryMinor,
        date,
        amount: v.parse(yenSchema, -latest.amount),
        lastPaymentDate: latest.date,
      });
    }
    return repayments;
  });
}
