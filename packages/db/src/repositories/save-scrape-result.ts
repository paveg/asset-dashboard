import { and, between, count, gte, inArray, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { addDays, jstDateOf } from "../domain/calendar.ts";
import type { Db } from "../index.ts";
import {
  accounts,
  assetHistory,
  assetSnapshots,
  cardWithdrawals,
  cashFlowReads,
  holdings,
  holdingSnapshots,
  liabilitySnapshots,
  transactions,
} from "../schema.ts";
import type { ScrapeResult } from "../types.ts";

const D1_MAX_BOUND_PARAMETERS = 100;

const MAX_MISSING_ROWS = 3;
const MAX_MISSING_SHARE = 0.2;

type Period = ScrapeResult["cashFlowCoverage"]["periods"][number];

// A covered period's transactions of the covered accounts: those stored and
// shown, those of them the result leaves out, and those the result lists.
export type PeriodCounts = Period & { stored: number; missing: number; listed: number };

// A page that lists no row of its period, or leaves out more of the period's
// shown rows than max(MAX_MISSING_ROWS, MAX_MISSING_SHARE of them), more
// likely rendered short than MoneyForward lost the rows.
function looksShort({ stored, missing, listed }: PeriodCounts): boolean {
  return (
    missing > 0 &&
    (listed === 0 || missing > Math.max(MAX_MISSING_ROWS, stored * MAX_MISSING_SHARE))
  );
}

// Saves the result in one D1 batch, so it lands whole or not at all. Saving
// the same result again leaves the same rows. A card withdrawal is keyed by
// its statement, so a statement whose date moves keeps one row. For each card
// in accounts, a stored statement dated on or after fetchedAt's date in JST
// that the result leaves out is deleted. Each asset history date the result
// lists replaces that date's stored categories whole. A liability list
// replaces the stored list of its date, even when it is empty.
//
// No transaction is deleted. Within each period of cashFlowCoverage, a stored
// transaction of a covered account that the result leaves out is marked
// missing, unless the period looksShort: such a period marks nothing and is
// returned in deletionSkipped. A transaction the result lists is shown again.
// A transaction without excluded keeps its stored flag. Each day of a period
// that does not look short is recorded as read at fetchedAt, in UTC, unless a
// later read of the day is already recorded.
export async function saveScrapeResult(
  db: Db,
  result: ScrapeResult,
): Promise<{ deletionSkipped: PeriodCounts[] }> {
  const storedExcluded = await excludedOf(
    db,
    result.transactions.filter((row) => row.excluded === undefined).map((row) => row.externalId),
  );
  const transactionRows = result.transactions.map(
    ({ accountExternalId, counterpartAccountExternalId, ...row }) => ({
      ...row,
      excluded: row.excluded ?? storedExcluded.get(row.externalId) ?? false,
      accountId: accountIdOf(accountExternalId),
      counterpartAccountId:
        counterpartAccountExternalId === null ? null : accountIdOf(counterpartAccountExternalId),
    }),
  );
  const snapshotRows = result.snapshots.map(({ accountExternalId, ...row }) => ({
    ...row,
    accountId: accountIdOf(accountExternalId),
  }));
  const holdingRows = result.holdings.map(({ accountExternalId, ...row }) => ({
    ...row,
    accountId: accountIdOf(accountExternalId),
  }));
  const holdingSnapshotRows = result.holdingSnapshots.map(({ holdingExternalId, ...row }) => ({
    ...row,
    holdingId: holdingIdOf(holdingExternalId),
  }));
  const withdrawalRows = result.cardWithdrawals.map(({ cardAccountExternalId, ...row }) => ({
    ...row,
    cardAccountId: accountIdOf(cardAccountExternalId),
  }));
  const scheduleStart = jstDateOf(new Date(result.fetchedAt));
  const cardExternalIds = result.accounts
    .filter((account) => account.type === "card")
    .map((account) => account.externalId);

  const historyDates = [...new Set(result.assetHistory.map((row) => row.date))];

  // Each bound as one JSON parameter, so a month of any length stays under
  // D1's limit on bound parameters.
  const listedTransactions = JSON.stringify(result.transactions.map((row) => row.externalId));
  const coveredAccounts = JSON.stringify(result.cashFlowCoverage.accountExternalIds);
  const shownIn = ({ start, end }: Period) =>
    and(
      isNull(transactions.missingSince),
      between(transactions.date, start, end),
      sql`${transactions.accountId} in (select ${accounts.id} from ${accounts} where ${accounts.externalId} in (select value from json_each(${coveredAccounts})))`,
    );
  const unlisted = sql`${transactions.externalId} not in (select value from json_each(${listedTransactions}))`;

  const covered = new Set(result.cashFlowCoverage.accountExternalIds);
  const periods = await Promise.all(
    result.cashFlowCoverage.periods.map(async (period): Promise<PeriodCounts> => {
      const [stored] = await db
        .select({ count: count(), missing: sql<number>`count(*) filter (where ${unlisted})` })
        .from(transactions)
        .where(shownIn(period));
      const listed = result.transactions.filter(
        (row) =>
          covered.has(row.accountExternalId) && row.date >= period.start && row.date <= period.end,
      ).length;
      return { ...period, stored: stored?.count ?? 0, missing: stored?.missing ?? 0, listed };
    }),
  );

  const fetchedAt = new Date(result.fetchedAt).toISOString();
  const readDays = new Set(periods.filter((period) => !looksShort(period)).flatMap(daysOf));
  const readRows = [...readDays].map((date) => ({ date, fetchedAt }));

  const statements: BatchItem<"sqlite">[] = [
    ...chunkByBoundParameters(result.accounts).map((rows) =>
      db
        .insert(accounts)
        .values(rows)
        .onConflictDoUpdate({
          target: accounts.externalId,
          set: {
            name: excluded(accounts.name),
            institution: excluded(accounts.institution),
            type: excluded(accounts.type),
          },
        }),
    ),
    ...periods
      .filter((period) => !looksShort(period))
      .map((period) =>
        db
          .update(transactions)
          .set({ missingSince: result.fetchedAt })
          .where(and(shownIn(period), unlisted)),
      ),
    ...chunkByBoundParameters(transactionRows).map((rows) =>
      db
        .insert(transactions)
        .values(rows)
        .onConflictDoUpdate({
          target: transactions.externalId,
          set: {
            accountId: excluded(transactions.accountId),
            date: excluded(transactions.date),
            amount: excluded(transactions.amount),
            categoryMajor: excluded(transactions.categoryMajor),
            categoryMinor: excluded(transactions.categoryMinor),
            description: excluded(transactions.description),
            isTransfer: excluded(transactions.isTransfer),
            excluded: excluded(transactions.excluded),
            counterpartAccountId: excluded(transactions.counterpartAccountId),
            // Raw, as a plain null would bind one parameter past the limit.
            missingSince: sql`null`,
          },
        }),
    ),
    ...chunkByBoundParameters(snapshotRows).map((rows) =>
      db
        .insert(assetSnapshots)
        .values(rows)
        .onConflictDoUpdate({
          target: [assetSnapshots.accountId, assetSnapshots.date, assetSnapshots.category],
          set: { amount: excluded(assetSnapshots.amount) },
        }),
    ),
    ...chunkByBoundParameters(holdingRows).map((rows) =>
      db
        .insert(holdings)
        .values(rows)
        .onConflictDoUpdate({
          target: holdings.externalId,
          set: {
            accountId: excluded(holdings.accountId),
            name: excluded(holdings.name),
            kind: excluded(holdings.kind),
          },
        }),
    ),
    ...chunkByBoundParameters(holdingSnapshotRows).map((rows) =>
      db
        .insert(holdingSnapshots)
        .values(rows)
        .onConflictDoUpdate({
          target: [holdingSnapshots.holdingId, holdingSnapshots.date],
          set: {
            value: excluded(holdingSnapshots.value),
            cost: excluded(holdingSnapshots.cost),
            dailyChange: excluded(holdingSnapshots.dailyChange),
          },
        }),
    ),
    ...chunk(cardExternalIds, D1_MAX_BOUND_PARAMETERS - 1).map((externalIds) =>
      db
        .delete(cardWithdrawals)
        .where(
          and(
            gte(cardWithdrawals.date, scheduleStart),
            inArray(
              cardWithdrawals.cardAccountId,
              db
                .select({ id: accounts.id })
                .from(accounts)
                .where(inArray(accounts.externalId, externalIds)),
            ),
          ),
        ),
    ),
    ...chunkByBoundParameters(withdrawalRows).map((rows) =>
      db
        .insert(cardWithdrawals)
        .values(rows)
        .onConflictDoUpdate({
          target: [cardWithdrawals.cardAccountId, cardWithdrawals.statementMonth],
          set: {
            date: excluded(cardWithdrawals.date),
            amount: excluded(cardWithdrawals.amount),
            confirmed: excluded(cardWithdrawals.confirmed),
          },
        }),
    ),
    ...chunk(historyDates, D1_MAX_BOUND_PARAMETERS).map((dates) =>
      db.delete(assetHistory).where(inArray(assetHistory.date, dates)),
    ),
    ...chunkByBoundParameters(result.assetHistory).map((rows) =>
      db.insert(assetHistory).values(rows),
    ),
    ...(result.liabilities === null
      ? []
      : [
          db
            .insert(liabilitySnapshots)
            .values(result.liabilities)
            .onConflictDoUpdate({
              target: liabilitySnapshots.date,
              set: { items: excluded(liabilitySnapshots.items) },
            }),
        ]),
    ...chunkByBoundParameters(readRows).map((rows) =>
      db
        .insert(cashFlowReads)
        .values(rows)
        .onConflictDoUpdate({
          target: cashFlowReads.date,
          set: {
            fetchedAt: sql`max(${cashFlowReads.fetchedAt}, ${excluded(cashFlowReads.fetchedAt)})`,
          },
        }),
    ),
  ];

  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  return { deletionSkipped: periods.filter(looksShort) };
}

function daysOf({ start, end }: Period): Period["start"][] {
  const days = [];
  for (let date = start; date <= end; date = addDays(date, 1)) days.push(date);
  return days;
}

// The stored 計算対象外 flag of each transaction stored under these ids. A
// crawler that predates the flag leaves it out of every row.
async function excludedOf(db: Db, externalIds: string[]): Promise<Map<string, boolean>> {
  if (externalIds.length === 0) return new Map();
  const rows = await db
    .select({ externalId: transactions.externalId, excluded: transactions.excluded })
    .from(transactions)
    .where(
      sql`${transactions.externalId} in (select value from json_each(${JSON.stringify(externalIds)}))`,
    );
  return new Map(rows.map((row) => [row.externalId, row.excluded]));
}

function accountIdOf(accountExternalId: string) {
  return sql<number>`(select ${accounts.id} from ${accounts} where ${accounts.externalId} = ${accountExternalId})`;
}

function holdingIdOf(holdingExternalId: string) {
  return sql<number>`(select ${holdings.id} from ${holdings} where ${holdings.externalId} = ${holdingExternalId})`;
}

function excluded(column: SQLiteColumn) {
  return sql.raw(`excluded."${column.name}"`);
}

// Each key of a row binds one parameter: a plain value, or an id subquery on
// one external id.
function chunkByBoundParameters<T extends object>(rows: T[]): T[][] {
  const [first] = rows;
  if (!first) return [];
  return chunk(rows, Math.floor(D1_MAX_BOUND_PARAMETERS / Object.keys(first).length));
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}
