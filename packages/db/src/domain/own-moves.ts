import { daysBetween } from "./calendar.ts";
import { CARD_WITHDRAWAL_MINOR } from "./card-billing.ts";
import { isLoanPayment } from "./loan-repayment.ts";
import type { BankTransaction } from "./monthly-series.ts";

// Money the user moved from one of their banks to another: `outflow` left
// one bank and `inflow`, the same amount, reached the other.
export type OwnMove = { outflow: BankTransaction; inflow: BankTransaction };

// The moves found in a bank history, and every transaction that is one side
// of a move, found as a pair or not.
export type OwnMoves = { pairs: OwnMove[]; rows: Set<BankTransaction> };

// The two sides of one move post this many days apart at most. A transfer
// between banks reaches the other bank the same day, or the next when it
// crosses a bank's cutoff.
export const PAIR_DAYS = 2;

// The user's moves between their own banks, which shift money from one bank
// to another and never change the total:
//
// - A transfer whose other side MoneyForward set to a bank.
// - An outflow of one bank and an inflow of another of the same amount, up
//   to PAIR_DAYS apart, whether or not MoneyForward lists either as a
//   transfer. A loan payment, a card's withdrawal and a transfer to or from
//   a card or securities pay something else, so they pair with nothing. A
//   side whose other side MoneyForward set pairs only with that bank. Sides
//   MoneyForward linked to each other pair first, then the closest in date,
//   and each side pairs once.
// - An inflow whose bank and description were paired more often than not,
//   as a transfer the user makes to themselves, named after them, whose
//   other side posted further apart than PAIR_DAYS.
export function ownMoves(transactions: BankTransaction[]): OwnMoves {
  const outflows = transactions.filter((row) => row.amount < 0 && mayMove(row));
  const inflowsByAmount = Map.groupBy(
    transactions.filter((row) => row.amount > 0 && mayMove(row)),
    (row): number => row.amount,
  );
  const candidates = outflows
    .flatMap((outflow) =>
      (inflowsByAmount.get(-outflow.amount) ?? []).flatMap((inflow) => {
        const gap = Math.abs(daysBetween(outflow.date, inflow.date));
        return gap <= PAIR_DAYS &&
          outflow.accountExternalId !== inflow.accountExternalId &&
          reaches(outflow, inflow.accountExternalId) &&
          reaches(inflow, outflow.accountExternalId)
          ? [{ outflow, inflow, gap, links: linked(outflow) + linked(inflow) }]
          : [];
      }),
    )
    .toSorted(
      (a, b) =>
        b.links - a.links ||
        a.gap - b.gap ||
        compare(a.outflow.date, b.outflow.date) ||
        compare(a.inflow.date, b.inflow.date) ||
        compare(keyOf(a.outflow), keyOf(b.outflow)) ||
        compare(keyOf(a.inflow), keyOf(b.inflow)),
    );
  const paired = new Set<BankTransaction>();
  const pairs: OwnMove[] = [];
  for (const { outflow, inflow } of candidates) {
    if (paired.has(outflow) || paired.has(inflow)) continue;
    paired.add(outflow).add(inflow);
    pairs.push({ outflow, inflow });
  }

  const rows = new Set(paired);
  for (const row of transactions) {
    if (row.isTransfer && row.counterpart?.type === "bank") rows.add(row);
  }
  const inflowsByName = Map.groupBy(
    transactions.filter((row) => row.amount > 0 && mayMove(row)),
    (row) => JSON.stringify([row.accountExternalId, row.description]),
  );
  for (const inflows of inflowsByName.values()) {
    const moved = inflows.filter((row) => paired.has(row)).length;
    if (moved * 2 > inflows.length) for (const row of inflows) rows.add(row);
  }
  return { pairs, rows };
}

function mayMove(row: BankTransaction): boolean {
  if (row.amount === 0 || isLoanPayment(row) || row.categoryMinor === CARD_WITHDRAWAL_MINOR) {
    return false;
  }
  const other = row.counterpart?.type;
  return other === undefined || other === "bank";
}

// Whether a side may pair with a side of `bank`: its other side is that bank,
// or not set.
function reaches(row: BankTransaction, bank: string): boolean {
  return row.counterpart === null || row.counterpart.externalId === bank;
}

function linked(row: BankTransaction): number {
  return row.counterpart === null ? 0 : 1;
}

function keyOf(row: BankTransaction): string {
  return JSON.stringify([row.accountExternalId, row.description, row.categoryMajor]);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
