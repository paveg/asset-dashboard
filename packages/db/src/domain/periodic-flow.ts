import { type IsoDate, type Yen } from "../types.ts";
import { addMonths, monthOf } from "./calendar.ts";
import { expectedInflows, INCOME_MAJOR, INCOME_SERIES, paysLikeIncome } from "./income.ts";
import { isLoanPayment } from "./loan-repayment.ts";
import {
  cautiousAmounts,
  dueDate,
  matchPayments,
  monthlySeries,
  paysRegularly,
  paysSteadily,
  regularPayments,
  seriesHistory,
  type BankTransaction,
  type MonthlySeries,
  type SeriesHistory,
  type SeriesKind,
} from "./monthly-series.ts";

// A flow expected on `date` from a series of bank transactions that are no
// loan, income or card payment: a utility bill, a subscription, a transfer
// to another of the user's accounts. amount leaves accountExternalId when
// negative. A transfer to another bank, transferAccountExternalId, reaches
// it as -amount on the same day. categoryMinor is MoneyForward's, or its
// categoryMajor for a transfer, which has none.
export type ExpectedPeriodicFlow = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  date: IsoDate;
  amount: Yen;
  history: SeriesHistory;
  transferAccountExternalId: string | null;
};

// A bill or a standing transfer is debited on its due date moved past a
// weekend, never before.
export const OUTFLOW_SERIES: SeriesKind = { shifts: ["later"], advanceDays: 0 };

// The category MoneyForward gives a card's withdrawal it cannot link to the
// card as a transfer.
const CARD_WITHDRAWAL_MINOR = "カード引き落とし";

// The flows expected from today through `to`, by date, of the bank
// transactions no other forecast reads:
//
// - Loan payments are loan-repayment.ts's, and inflows in the income
//   category income.ts's.
// - A card's withdrawal comes from its statement or estimate, so a transfer
//   to a card and an outflow in the card withdrawal category are left out. So
//   is a transfer whose other side is unknown, which may pay a card.
// - A transfer between two banks is expected from the bank it leaves, which
//   names where it goes, so the bank it reaches leaves its side out.
//
// The rest form series (see monthlySeries) by account, description,
// category, direction and the other side of a transfer. An outflow is
// expected like a loan repayment, and an inflow like an income, with its
// gates and amounts. An outflow series is expected only while it pays
// regularly and steadily (see monthly-series.ts), so spending on varying
// days or in varying amounts, as at an ATM or a shop, is not. Its payment
// is the largest of the latest months, and a due date already past without
// one is still owed, so it moves to today, from last month on.
export function expectedPeriodicFlows({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): ExpectedPeriodicFlow[] {
  const rows = transactions
    .filter(isPeriodic)
    .map((row) => ({ ...row, categoryMinor: row.categoryMinor ?? row.categoryMajor }));
  const groups = Map.groupBy(rows, (row) =>
    JSON.stringify([row.amount < 0, row.counterpart?.externalId ?? null]),
  );
  return [...groups.values()]
    .flatMap((payments) => {
      const [first] = payments;
      if (!first) return [];
      const outflow = first.amount < 0;
      const transferAccountExternalId =
        outflow && first.counterpart?.type === "bank" ? first.counterpart.externalId : null;
      return monthlySeries({ payments, today, kind: outflow ? OUTFLOW_SERIES : INCOME_SERIES })
        .filter((series) =>
          outflow
            ? paysRegularly(series, today) && paysSteadily(series, today)
            : paysLikeIncome(series, today),
        )
        .flatMap((series) => {
          const { accountExternalId, description, categoryMinor } = series;
          const history = seriesHistory(series);
          const flows = outflow
            ? expectedOutflows(series, today, to)
            : expectedInflows(series, today, to);
          return flows.map(({ date, amount }): ExpectedPeriodicFlow => ({
            accountExternalId,
            description,
            categoryMinor,
            date,
            amount,
            history,
            transferAccountExternalId,
          }));
        });
    })
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
}

function isPeriodic(row: BankTransaction): boolean {
  if (row.amount === 0 || isLoanPayment(row)) return false;
  if (row.amount > 0 && row.categoryMajor === INCOME_MAJOR) return false;
  if (row.categoryMinor === CARD_WITHDRAWAL_MINOR) return false;
  if (!row.isTransfer) return true;
  const other = row.counterpart?.type;
  return other === "securities" || (other === "bank" && row.amount < 0);
}

// The series pays as many outflows a month as it paid in at least two of
// the three months before this one, each at its cautious amount (see
// cautiousAmounts). Each month from last month on owes the outflows its
// payments did not match by amount, after the latest month that paid them
// all.
function expectedOutflows(
  series: MonthlySeries,
  today: IsoDate,
  to: IsoDate,
): { date: IsoDate; amount: Yen }[] {
  const { rule, paidByMonth } = series;
  const regular = regularPayments(series, series.regularCount);
  if (!regular) return [];
  const amounts = cautiousAmounts(series, regular.payments);

  const expected: { date: IsoDate; amount: Yen }[] = [];
  const lastMonth = addMonths(monthOf(today), -1);
  const start = regular.month < lastMonth ? lastMonth : addMonths(regular.month, 1);
  for (let month = start; month <= monthOf(to); month = addMonths(month, 1)) {
    const scheduled = dueDate(month, rule);
    const date = scheduled < today ? today : scheduled;
    if (to < date) continue;
    const paid = matchPayments(regular.payments, paidByMonth.get(month) ?? []);
    for (const outflow of regular.payments.filter((row) => !paid.has(row))) {
      expected.push({ date, amount: amounts.get(outflow) ?? outflow.amount });
    }
  }
  return expected;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
