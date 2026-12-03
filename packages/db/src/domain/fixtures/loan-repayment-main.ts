// expectedLoanRepayments as main had it at 1f6f946, before it moved onto
// monthly-series.ts. loan-repayment.test.ts checks that the two agree.
import * as v from "valibot";
import { yenSchema, type IsoDate, type Yen, type YearMonth } from "../../types.ts";
import { addMonths, dayInMonth, daysBetween, monthOf, nextWeekday } from "../calendar.ts";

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
// A day of the month that names the last day (末日) of every month, since
// dayInMonth moves it to the last day of a shorter month.
const LAST_DAY = 31;
// A payment may post up to this many days after its due date moved past a
// weekend, as after public holidays or the year-end bank holidays (12/31 to
// 1/3), which move a Thursday 12/31 to Monday 1/4.
const POSTING_TOLERANCE_DAYS = 4;

// The earliest transaction expectedLoanRepayments reads.
export function loanHistoryStart(today: IsoDate): IsoDate {
  return dayInMonth(addMonths(monthOf(today), -HISTORY_MONTHS), 1);
}

// The repayments expected from last month through `to`, by date. A loan
// payment is a non-transfer outflow whose categoryMinor names a loan (ローン).
// Payments with the same account, description and categoryMinor form a
// series that may hold several loans due on the same day.
//
// A series is due on the day of the month whose due dates, moved past a
// weekend, explain the most payments. A payment is explained when it posts on
// that date or up to POSTING_TOLERANCE_DAYS after it, and it pays the month
// of the due date it explains, not the month it posted in. Ties go to the day
// whose payments came least late, then to the later day, so payments on the
// 30th of 30-day months make a 末日 series.
//
// A series repays monthly when it paid in at least two of the three months
// before today's month. Its loans are the payments of the latest month with
// the most payments, and each later month owes the loans its payments did
// not match by amount, from last month on. A date already past is still
// owed, so it moves to today.
export function expectedLoanRepayments({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): LoanRepayment[] {
  const historyStart = loanHistoryStart(today);
  const payments = transactions
    .filter(
      (row) =>
        !row.isTransfer &&
        row.amount < 0 &&
        row.categoryMinor?.includes("ローン") === true &&
        historyStart <= row.date,
    )
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
  const series = Map.groupBy(payments, (row) =>
    JSON.stringify([row.accountExternalId, row.description, row.categoryMinor]),
  );

  return [...series.values()]
    .flatMap((rows) => seriesRepayments(rows, today, to))
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
}

function seriesRepayments(rows: BankTransaction[], today: IsoDate, to: IsoDate): LoanRepayment[] {
  const [first] = rows;
  if (!first?.categoryMinor) return [];
  const { accountExternalId, description, categoryMinor } = first;

  const dueDay = dueDayOf(rows);
  const paidByMonth = new Map<YearMonth, BankTransaction[]>();
  for (const row of rows) {
    const month = dueOf(row.date, dueDay)?.month;
    if (month) paidByMonth.set(month, [...(paidByMonth.get(month) ?? []), row]);
  }

  const thisMonth = monthOf(today);
  const recentlyPaid = Array.from({ length: HISTORY_MONTHS }, (_, i) =>
    addMonths(thisMonth, -(i + 1)),
  ).filter((month) => paidByMonth.has(month)).length;
  if (recentlyPaid < MIN_PAID_MONTHS) return [];

  const loanCount = Math.max(...[...paidByMonth.values()].map((paid) => paid.length));
  const latestFullMonth = [...paidByMonth]
    .filter(([, paid]) => paid.length === loanCount)
    .toSorted(([a], [b]) => compare(a, b))
    .at(-1);
  if (!latestFullMonth) return [];
  const [loanMonth, loans] = latestFullMonth;

  const repayments: LoanRepayment[] = [];
  const lastMonth = addMonths(thisMonth, -1);
  const start = loanMonth < lastMonth ? lastMonth : addMonths(loanMonth, 1);
  for (let month = start; month <= monthOf(to); month = addMonths(month, 1)) {
    const scheduled = nextWeekday(dayInMonth(month, dueDay));
    const date = scheduled < today ? today : scheduled;
    if (to < date) continue;
    for (const loan of unpaidLoans(loans, paidByMonth.get(month) ?? [])) {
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

// The day of the month (LAST_DAY for 末日) that explains the most payments.
function dueDayOf(rows: BankTransaction[]): number {
  let best = { day: LAST_DAY, explained: -1, delay: 0 };
  for (let day = LAST_DAY; day >= 1; day--) {
    const delays = rows.flatMap((row) => dueOf(row.date, day)?.delay ?? []);
    const fit = { day, explained: delays.length, delay: delays.reduce((a, b) => a + b, 0) };
    if (
      fit.explained > best.explained ||
      (fit.explained === best.explained && fit.delay < best.delay)
    ) {
      best = fit;
    }
  }
  return best.day;
}

// The month whose due date on dueDay a payment on `date` pays, and how many
// days after that due date, moved past a weekend, the payment posted.
function dueOf(date: IsoDate, dueDay: number): { month: YearMonth; delay: number } | undefined {
  for (const month of [monthOf(date), addMonths(monthOf(date), -1)]) {
    const delay = daysBetween(nextWeekday(dayInMonth(month, dueDay)), date);
    if (0 <= delay && delay <= POSTING_TOLERANCE_DAYS) return { month, delay };
  }
  return undefined;
}

// The loans that the payments of a month leave unpaid. Each payment pays the
// loan whose amount is closest to its own.
function unpaidLoans(loans: BankTransaction[], paid: BankTransaction[]): BankTransaction[] {
  const unpaid = [...loans];
  for (const payment of paid) {
    const [closest] = unpaid.toSorted(
      (a, b) => Math.abs(a.amount - payment.amount) - Math.abs(b.amount - payment.amount),
    );
    if (closest) unpaid.splice(unpaid.indexOf(closest), 1);
  }
  return unpaid;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
