import * as v from "valibot";
import { yenSchema, type IsoDate, type YearMonth, type Yen } from "../types.ts";
import { addMonths, monthOf } from "./calendar.ts";
import { CARD_WITHDRAWAL_MINOR } from "./card-billing.ts";
import { isLoanPayment } from "./loan-repayment.ts";
import {
  AMOUNT_SPREAD,
  cautiousAmounts,
  dueDate,
  dueMonthOf,
  isDueMonth,
  matchPayments,
  MIN_PROJECTED_YEN,
  monthlySeries,
  paysFixed,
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
import { ownMoves, plainDescription, type OwnMove } from "./own-moves.ts";

// A flow expected on `date` from a series of bank transactions that are no
// loan, income, card payment or move between the user's own banks: a utility
// bill, a subscription, a transfer to securities. amount leaves
// accountExternalId when negative and reaches it when positive.
// categoryMinor is MoneyForward's, or its categoryMajor for a transfer,
// which has none.
export type ExpectedPeriodicFlow = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
  date: IsoDate;
  amount: Yen;
  history: SeriesHistory;
};

// One bank's side of a standing transfer, as its own transactions list it.
export type TransferSide = {
  accountExternalId: string;
  description: string;
  categoryMinor: string;
};

// The sides of a standing transfer still to post: both, or the one whose
// bank has not listed it yet while the other bank has.
export type PendingSides = "both" | "source" | "destination";

// A standing transfer between two of the user's banks expected on `date`:
// amount leaves source and reaches destination, on the pending sides.
// history holds the payments of the side that leaves.
export type ExpectedStandingTransfer = {
  source: TransferSide;
  destination: TransferSide;
  date: IsoDate;
  amount: Yen;
  pending: PendingSides;
  history: SeriesHistory;
};

// A bill or a savings plan is debited on its due date moved past a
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

// The kinds of series an outflow forms, tried in order: due every other
// month, paid in all three of its due months in the six months before this
// one, then due every month.
const OUTFLOW_KINDS: readonly SeriesKind[] = [{ ...OUTFLOW_SERIES, period: 2 }, OUTFLOW_SERIES];

// A standing transfer between two banks is debited on its due date moved
// past a weekend, never early or late, each of its three history months.
const STANDING_SERIES: SeriesKind = {
  shifts: ["later"],
  advanceDays: 0,
  lateDays: 0,
  period: 1,
  paidMonths: 3,
  onTimeMonths: 3,
};

// The earliest transaction expectedPeriodicFlows and expectedStandingTransfers
// read.
export function periodicHistoryStart(today: IsoDate): IsoDate {
  return [...OUTFLOW_KINDS, STANDING_SERIES]
    .map((kind) => seriesHistoryStart(today, kind))
    .reduce((a, b) => (a < b ? a : b));
}

// The outflows expected from today through `to`, by date, of the bank
// transactions no other forecast reads:
//
// - Loan payments are loan-repayment.ts's.
// - A card's withdrawal comes from its statement or estimate, so a transfer
//   to a card and an outflow in the card withdrawal category are left out.
// - A move between the user's own banks (see ownMoves) is theirs to make, so
//   it is never expected here. expectedStandingTransfers expects the
//   standing ones.
// - An inflow is never expected here. Only an income is (see
//   expectedIncomes), so money that may not come, as a refund, a partner's
//   transfer or one of the same amount each month that nothing explains,
//   never makes the forecast look better than it is.
// - A transfer whose other side is unknown (未設定) may pay a card. It pays a
//   due month of a series of its account and description that paid nothing
//   for that month, when its amount keeps the series' payments within
//   AMOUNT_SPREAD of each other.
//
// The rest form series (see monthlySeries) by account, description,
// category, whether they are transfers and the other side of a transfer, due
// every other month when they pay so, else every month. A series is expected
// like a loan repayment, only while it pays regularly and steadily (see
// monthly-series.ts), so spending on varying days or in varying amounts, as
// at an ATM or a shop, is not. A transfer to securities or to an account
// MoneyForward does not know, as a savings plan (積立), is expected the same
// way, so a plan whose amount the user changed is still expected. Its
// payment is the largest of the latest months, and a due date already past
// without one is still owed, so it moves to today, from last month on.
// Interest the user pays is expected as any outflow. An outflow under
// MIN_PROJECTED_YEN is not expected.
export function expectedPeriodicFlows({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): ExpectedPeriodicFlow[] {
  const moves = ownMoves(transactions).rows;
  const others = transactions.filter((row) => !moves.has(row));
  const rows = others
    .filter(isPeriodic)
    .map((row) => ({ ...row, categoryMinor: row.categoryMinor ?? row.categoryMajor }));
  // Each unlinked transfer pays one due month of one series at most.
  const unlinked = new Set(others.filter(isUnlinkedTransfer));
  const groups = Map.groupBy(rows, (row) =>
    JSON.stringify([row.isTransfer, row.counterpart?.externalId ?? null]),
  );
  return [...groups.values()]
    .flatMap((payments) =>
      expectedSeries(payments, today).flatMap(({ series, kind }) => {
        const paidSeries = withUnlinked({ series, kind, unlinked });
        const { accountExternalId, description, categoryMinor } = paidSeries;
        const history = seriesHistory(paidSeries);
        return expectedOutflows(paidSeries, today, to)
          .filter(({ amount }) => -amount >= MIN_PROJECTED_YEN)
          .map(({ date, amount }): ExpectedPeriodicFlow => ({
            accountExternalId,
            description,
            categoryMinor,
            date,
            amount,
            history,
          }));
      }),
    )
    .toSorted((a, b) => compare(a.date, b.date) || a.amount - b.amount);
}

// The standing transfers between the user's banks expected from this month
// through `to`, by date. A standing transfer is a series (see monthlySeries)
// of moves between two banks (see ownMoves), by the bank they leave and
// reach and the description the bank they leave gives them. It is expected
// only when, in each of the three months before this one, a move of one
// amount, the same each month, left on its due date and reached the other
// bank, with at most one other move of the series in those months (see
// paysRegularly), so money moved at will is not, and when it moves at least
// MIN_PROJECTED_YEN.
//
// A bank lists a month's move as a transaction of the side's description
// and amount that pays that month (see dueMonthOf) and is no side of a move
// with a third bank, so a refund or another move of the same amount is not
// taken for it. A month whose move neither bank lists is expected on both
// sides on the due date, and one both list is not. A month whose move one
// bank lists and the other not yet is expected on the other side only: the
// money already left the bank it leaves, or the bank it reaches already holds
// it, so it is counted once.
export function expectedStandingTransfers({
  today,
  to,
  transactions,
}: {
  today: IsoDate;
  to: IsoDate;
  transactions: BankTransaction[];
}): ExpectedStandingTransfer[] {
  const { pairs } = ownMoves(transactions);
  const otherBankOf = new Map(
    pairs.flatMap(({ outflow, inflow }) => [
      [outflow, inflow.accountExternalId],
      [inflow, outflow.accountExternalId],
    ]),
  );
  const moveOf = new Map<BankTransaction, OwnMove>(
    pairs.map((move) => [
      {
        ...move.outflow,
        categoryMinor: move.outflow.categoryMinor ?? move.outflow.categoryMajor,
        counterpart: { externalId: move.inflow.accountExternalId, type: "bank" },
      },
      move,
    ]),
  );
  const byDestination = Map.groupBy(moveOf.keys(), (row) => row.counterpart?.externalId);
  return [...byDestination.values()]
    .flatMap((payments) =>
      monthlySeries({ payments, today, kind: STANDING_SERIES })
        .filter(
          (series) =>
            series.regularCount === 1 && paysRegularly(series, today) && paysFixed(series),
        )
        .flatMap((series) => {
          const latest = regularPayments(series, 1)?.payments[0];
          const move = latest && moveOf.get(latest);
          if (!move) return [];
          const { inflow } = move;
          const amount = v.parse(yenSchema, inflow.amount);
          if (amount < MIN_PROJECTED_YEN) return [];
          const source: TransferSide = {
            accountExternalId: series.accountExternalId,
            description: series.description,
            categoryMinor: series.categoryMinor,
          };
          const destination: TransferSide = {
            accountExternalId: inflow.accountExternalId,
            description: inflow.description,
            categoryMinor: inflow.categoryMinor ?? inflow.categoryMajor,
          };
          const listed = (
            side: TransferSide,
            other: TransferSide,
            signed: number,
            month: YearMonth,
          ) =>
            transactions.some(
              (row) =>
                row.accountExternalId === side.accountExternalId &&
                plainDescription(row.description) === plainDescription(side.description) &&
                row.amount === signed &&
                (otherBankOf.get(row) ?? other.accountExternalId) === other.accountExternalId &&
                dueMonthOf(series, row.date, OUTFLOW_SERIES) === month,
            );
          const history = seriesHistory(series);
          const expected: ExpectedStandingTransfer[] = [];
          for (let month = monthOf(today); month <= monthOf(to); month = addMonths(month, 1)) {
            const date = dueDate(month, series.rule);
            const left = listed(source, destination, -amount, month);
            const reached = listed(destination, source, amount, month);
            if (to < date || (left && reached)) continue;
            const pending = left ? "destination" : reached ? "source" : "both";
            expected.push({ source, destination, date, amount, pending, history });
          }
          return expected;
        }),
    )
    .toSorted(
      (a, b) =>
        compare(a.date, b.date) ||
        compare(a.source.accountExternalId, b.source.accountExternalId) ||
        compare(a.source.description, b.source.description),
    );
}

function isPeriodic(row: BankTransaction): boolean {
  if (row.amount >= 0 || isLoanPayment(row)) return false;
  if (row.categoryMinor === CARD_WITHDRAWAL_MINOR) return false;
  if (!row.isTransfer) return true;
  const other = row.counterpart?.type;
  return other === "securities" || other === undefined;
}

function isUnlinkedTransfer(row: BankTransaction): boolean {
  return row.isTransfer && row.counterpart === null && row.amount < 0;
}

// The series of `payments` that pass the gates, each with the kind it formed
// under: every other month where it pays so, else every month.
function expectedSeries(
  payments: BankTransaction[],
  today: IsoDate,
): { series: MonthlySeries; kind: SeriesKind }[] {
  const found = new Map<string, { series: MonthlySeries; kind: SeriesKind }>();
  for (const kind of OUTFLOW_KINDS) {
    for (const series of monthlySeries({ payments, today, kind })) {
      const passes = paysRegularly(series, today) && paysSteadily(series);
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
  unlinked,
}: {
  series: MonthlySeries;
  kind: SeriesKind;
  unlinked: Set<BankTransaction>;
}): MonthlySeries {
  const { least, most } = seriesHistory(series);
  const paidByMonth = new Map(series.paidByMonth);
  for (const row of unlinked) {
    const size = Math.abs(row.amount);
    if (
      row.accountExternalId !== series.accountExternalId ||
      row.description !== series.description ||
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
