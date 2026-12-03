import { type IsoDate, type Yen } from "../types.ts";
import { addMonths, monthOf } from "./calendar.ts";
import { expectedInflows, INCOME_MAJOR, INCOME_SERIES, paysLikeIncome } from "./income.ts";
import { isLoanPayment } from "./loan-repayment.ts";
import {
  AMOUNT_SPREAD,
  cautiousAmounts,
  dueDate,
  dueMonthOf,
  isDueMonth,
  matchPayments,
  monthlySeries,
  paysRegularly,
  paysSteadily,
  regularPayments,
  seriesHistory,
  seriesHistoryStart,
  type BankTransaction,
  type MonthlySeries,
  type SeriesHistory,
  type SeriesKind,
} from "./monthly-series.ts";

// A flow expected on `date` from a series of bank transactions that are no
// loan, income or card payment: a utility bill, a subscription, a transfer
// between the user's own accounts. amount leaves accountExternalId when
// negative and reaches it when positive. transferAccountExternalId is the
// other bank of a transfer between two banks. categoryMinor is
// MoneyForward's, or its categoryMajor for a transfer, which has none.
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
// weekend. One may be paid up to 10 days early, or debited again (再振替) up
// to 10 days late after its debit failed. It must have paid each of its
// three history months, three times on time, so an ATM withdrawal in two of
// three months, or once a month on scattered days, is not expected.
export const OUTFLOW_SERIES: SeriesKind = {
  shifts: ["later"],
  advanceDays: 10,
  lateDays: 10,
  period: 1,
  paidMonths: 3,
  onTimeMonths: 3,
};

// The kinds of series an outflow and an inflow form, tried in order: due
// every other month, paid in all three of its due months in the six months
// before this one, then due every month. An inflow is due like an income.
const OUTFLOW_KINDS: readonly SeriesKind[] = [{ ...OUTFLOW_SERIES, period: 2 }, OUTFLOW_SERIES];
const INFLOW_KINDS: readonly SeriesKind[] = [
  { ...INCOME_SERIES, period: 2, paidMonths: 3 },
  INCOME_SERIES,
];

// The earliest transaction expectedPeriodicFlows reads.
export function periodicHistoryStart(today: IsoDate): IsoDate {
  return [...OUTFLOW_KINDS, ...INFLOW_KINDS]
    .map((kind) => seriesHistoryStart(today, kind))
    .reduce((a, b) => (a < b ? a : b));
}

// The category MoneyForward gives a card's withdrawal it cannot link to the
// card as a transfer.
const CARD_WITHDRAWAL_MINOR = "カード引き落とし";

// The flows expected from today through `to`, by date, of the bank
// transactions no other forecast reads:
//
// - Loan payments are loan-repayment.ts's, and inflows in the income
//   category income.ts's.
// - A card's withdrawal comes from its statement or estimate, so a transfer
//   to or from a card and an outflow in the card withdrawal category are left
//   out.
// - A transfer whose other side is unknown (未設定) may pay a card, so it
//   forms no series. It only pays a due month of a series of its account,
//   direction and description that paid nothing for that month, when its
//   amount keeps the series' payments within AMOUNT_SPREAD of each other.
// - Each bank is expected from its own transactions only. A transfer between
//   two banks is an outflow of the bank it leaves and an inflow of the bank
//   it reaches, whether or not that bank lists it as a transfer, so a side
//   one bank has not imported yet is never expected from the other's.
//
// The rest form series (see monthlySeries) by account, description,
// category, direction and the other side of a transfer, due every other
// month when they pay so, else every month. An outflow is expected like a
// loan repayment, and an inflow like an income, with its gates and amounts.
// An outflow series is expected only while it pays regularly and steadily
// (see monthly-series.ts), so spending on varying days or in varying
// amounts, as at an ATM or a shop, is not. Its payment is the largest of the
// latest months, and a due date already past without one is still owed, so
// it moves to today, from last month on.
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
  // Each unlinked transfer pays one due month of one series at most.
  const unlinked = new Set(transactions.filter(isUnlinkedTransfer));
  const groups = Map.groupBy(rows, (row) =>
    JSON.stringify([row.amount < 0, row.counterpart?.externalId ?? null]),
  );
  return [...groups.values()]
    .flatMap((payments) => {
      const [first] = payments;
      if (!first) return [];
      const outflow = first.amount < 0;
      const transferAccountExternalId =
        first.counterpart?.type === "bank" ? first.counterpart.externalId : null;
      return expectedSeries(payments, today, outflow).flatMap(({ series, kind }) => {
        const paidSeries = withUnlinked({ series, kind, outflow, unlinked });
        const { accountExternalId, description, categoryMinor } = paidSeries;
        const history = seriesHistory(paidSeries);
        const flows = outflow
          ? expectedOutflows(paidSeries, today, to)
          : expectedInflows(paidSeries, today, to);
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
  return other === "securities" || other === "bank";
}

function isUnlinkedTransfer(row: BankTransaction): boolean {
  return row.isTransfer && row.counterpart === null && row.amount !== 0;
}

// The series of `payments` that pass the gates of their direction, each with
// the kind it formed under: every other month where it pays so, else every
// month.
function expectedSeries(
  payments: BankTransaction[],
  today: IsoDate,
  outflow: boolean,
): { series: MonthlySeries; kind: SeriesKind }[] {
  const found = new Map<string, { series: MonthlySeries; kind: SeriesKind }>();
  for (const kind of outflow ? OUTFLOW_KINDS : INFLOW_KINDS) {
    for (const series of monthlySeries({ payments, today, kind })) {
      const passes = outflow
        ? paysRegularly(series, today) && paysSteadily(series)
        : paysLikeIncome(series, today);
      const key = JSON.stringify([
        series.accountExternalId,
        series.description,
        series.categoryMinor,
      ]);
      if (passes && !found.has(key)) found.set(key, { series, kind });
    }
  }
  return [...found.values()];
}

// The series with the unlinked transfers that pay its due months added, and
// taken out of `unlinked` (see expectedPeriodicFlows).
function withUnlinked({
  series,
  kind,
  outflow,
  unlinked,
}: {
  series: MonthlySeries;
  kind: SeriesKind;
  outflow: boolean;
  unlinked: Set<BankTransaction>;
}): MonthlySeries {
  const { least, most } = seriesHistory(series);
  const paidByMonth = new Map(series.paidByMonth);
  for (const row of unlinked) {
    const size = Math.abs(row.amount);
    if (
      row.accountExternalId !== series.accountExternalId ||
      row.description !== series.description ||
      row.amount < 0 !== outflow ||
      Math.max(most, size) > AMOUNT_SPREAD * Math.min(least, size)
    ) {
      continue;
    }
    const month = dueMonthOf(series, row.date, kind);
    if (month && isDueMonth(series, month) && !paidByMonth.has(month)) {
      paidByMonth.set(month, [row]);
      unlinked.delete(row);
    }
  }
  return { ...series, paidByMonth };
}

// The series pays as many outflows a due month as its regularCount, each at
// its cautious amount (see cautiousAmounts). Each due month from last month
// on owes the outflows its payments did not match by amount, after the
// latest month that paid them all.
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
    if (to < date || !isDueMonth(series, month)) continue;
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
