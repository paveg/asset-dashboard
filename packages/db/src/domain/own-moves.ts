import { daysBetween, monthOf } from "./calendar.ts";
import { CARD_WITHDRAWAL_MINOR } from "./card-billing.ts";
import { INCOME_MAJOR } from "./income.ts";
import { isLoanPayment } from "./loan-repayment.ts";
import type { BankTransaction } from "./monthly-series.ts";

// Money the user moved from one of their banks to another: `outflow` left
// one bank and `inflow`, the same amount, reached the other.
export type OwnMove = { outflow: BankTransaction; inflow: BankTransaction };

// The moves found in a bank history: every transaction that is one side of
// a move, and the sides paired where both banks list the move.
export type OwnMoves = { pairs: OwnMove[]; rows: Set<BankTransaction> };

// The two sides of one move post this many days apart at most: the same day,
// or the next business day after a weekend or holidays, as a Thursday 12/31
// transfer that reaches the other bank on Monday 1/4.
export const MOVE_DAYS = 4;

// A counterparty takes the user's own name once a move of it reached another
// of their banks in this many different months.
const LEARNED_MONTHS = 2;

// The categories MoneyForward gives a move it does not know as one:
// unclassified or a transfer, and an income for the side that reaches a bank.
// A bill it classified, as rent (家賃) or insurance (保険), is never a move.
const UNCLASSIFIED_MAJOR = "未分類";
const TRANSFER_MAJOR = "振替";

// Words that name the kind of a bank transaction, not its other party.
const KIND_WORDS =
  /振込|振替|送金|入金|出金|定額|自動|フリコミ|フリカエ|ソウキン|テイガク|ジドウ/gu;

// The user's moves between their own banks, which shift money from one bank
// to another and never change the total. A move is known by who it names,
// never by its amount and date alone, so a bill or a partner's transfer that
// matches one by chance is not taken for one:
//
// - A transfer MoneyForward linked to another of the user's banks.
// - A transaction whose other party (see counterpartyOf) is the user: one a
//   linked transfer names, or one that, in LEARNED_MONTHS different months,
//   an outflow of one bank paid and an inflow of the same amount to another
//   bank received up to MOVE_DAYS later. A partner who only sends money
//   never takes the user's name.
// - The other side of a linked transfer: an inflow, or an outflow, of the
//   same amount at the bank it links, up to MOVE_DAYS apart, that names the
//   user or no one, as 「フリコミ」.
//
// A loan payment, a card's withdrawal, a transfer to or from a card or
// securities, and a bill MoneyForward classified pay something else, so they
// are never a move. The sides of one move pair two linked sides first, then
// a linked side or two sides that name the same party, then the rest, the
// closest in date first, each once.
export function ownMoves(transactions: BankTransaction[]): OwnMoves {
  const candidates = transactions.filter(mayMove);
  const names = userNames(candidates);
  const own = new Set(
    candidates.filter((row) => isLinked(row) || names.has(counterpartyOf(row.description))),
  );

  const inflowsByAmount = Map.groupBy(
    candidates.filter((row) => row.amount > 0),
    (row): number => row.amount,
  );
  const pairings = candidates
    .filter((row) => row.amount < 0)
    .flatMap((outflow) =>
      (inflowsByAmount.get(-outflow.amount) ?? []).flatMap((inflow) => {
        const gap = Math.abs(daysBetween(outflow.date, inflow.date));
        // A side that names someone else is not the other side of a linked
        // transfer.
        const unnamed = (row: BankTransaction) =>
          own.has(row) || counterpartyOf(row.description) === "";
        const known =
          (own.has(outflow) && own.has(inflow)) ||
          (isLinked(outflow) && unnamed(inflow)) ||
          (isLinked(inflow) && unnamed(outflow));
        return known &&
          gap <= MOVE_DAYS &&
          outflow.accountExternalId !== inflow.accountExternalId &&
          reaches(outflow, inflow.accountExternalId) &&
          reaches(inflow, outflow.accountExternalId)
          ? [{ outflow, inflow, gap, certainty: certainty(outflow, inflow) }]
          : [];
      }),
    )
    .toSorted(
      (a, b) =>
        b.certainty - a.certainty ||
        a.gap - b.gap ||
        compare(a.outflow.date, b.outflow.date) ||
        compare(a.inflow.date, b.inflow.date) ||
        compare(keyOf(a.outflow), keyOf(b.outflow)) ||
        compare(keyOf(a.inflow), keyOf(b.inflow)),
    );
  const rows = new Set(own);
  const paired = new Set<BankTransaction>();
  const pairs: OwnMove[] = [];
  for (const { outflow, inflow } of pairings) {
    if (paired.has(outflow) || paired.has(inflow)) continue;
    paired.add(outflow).add(inflow);
    rows.add(outflow).add(inflow);
    pairs.push({ outflow, inflow });
  }
  return { pairs, rows };
}

// A description as banks vary it between months and from each other: in
// full-width or half-width characters, with spaces, digits such as a branch
// code, and signs.
export function plainDescription(description: string): string {
  return description.normalize("NFKC").replace(/[\s\d()*.,、。・/\\-]/gu, "");
}

// The other party a description names: its plain form (see plainDescription)
// without the words that name the kind of transaction, so 「振込1 ﾔﾏﾀﾞ ﾊﾅｺ」
// and 「振込 ヤマダハナコ」 both name ヤマダハナコ. Empty when it names none.
export function counterpartyOf(description: string): string {
  return plainDescription(description).replace(KIND_WORDS, "");
}

// The other parties that are the user (see ownMoves).
function userNames(candidates: BankTransaction[]): Set<string> {
  const names = new Set(candidates.filter(isLinked).map((row) => counterpartyOf(row.description)));
  const unlinked = candidates.filter((row) => !isLinked(row));
  const inflows = Map.groupBy(
    unlinked.filter((row) => row.amount > 0),
    (row) => JSON.stringify([counterpartyOf(row.description), row.amount]),
  );
  const months = new Map<string, Set<string>>();
  for (const outflow of unlinked.filter((row) => row.amount < 0)) {
    const name = counterpartyOf(outflow.description);
    const received = (inflows.get(JSON.stringify([name, -outflow.amount])) ?? []).some(
      (inflow) =>
        inflow.accountExternalId !== outflow.accountExternalId &&
        0 <= daysBetween(outflow.date, inflow.date) &&
        daysBetween(outflow.date, inflow.date) <= MOVE_DAYS,
    );
    if (received) months.set(name, (months.get(name) ?? new Set()).add(monthOf(outflow.date)));
  }
  for (const [name, moved] of months) if (moved.size >= LEARNED_MONTHS) names.add(name);
  names.delete("");
  return names;
}

function mayMove(row: BankTransaction): boolean {
  if (row.amount === 0 || isLoanPayment(row) || row.categoryMinor === CARD_WITHDRAWAL_MINOR) {
    return false;
  }
  if (row.counterpart !== null) return row.counterpart.type === "bank";
  return (
    row.isTransfer ||
    row.categoryMajor === UNCLASSIFIED_MAJOR ||
    row.categoryMajor === TRANSFER_MAJOR ||
    (row.amount > 0 && row.categoryMajor === INCOME_MAJOR)
  );
}

// How surely two sides are one move: 2 when MoneyForward linked both, 1 when
// it linked one or both name the same party, else 0.
function certainty(outflow: BankTransaction, inflow: BankTransaction): number {
  if (isLinked(outflow) && isLinked(inflow)) return 2;
  const name = counterpartyOf(outflow.description);
  return isLinked(outflow) ||
    isLinked(inflow) ||
    (name !== "" && name === counterpartyOf(inflow.description))
    ? 1
    : 0;
}

function isLinked(row: BankTransaction): boolean {
  return row.isTransfer && row.counterpart?.type === "bank";
}

// Whether a side may pair with a side of `bank`: its other side is that bank,
// or not set.
function reaches(row: BankTransaction, bank: string): boolean {
  return row.counterpart === null || row.counterpart.externalId === bank;
}

function keyOf(row: BankTransaction): string {
  return JSON.stringify([row.accountExternalId, row.description, row.categoryMajor]);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
