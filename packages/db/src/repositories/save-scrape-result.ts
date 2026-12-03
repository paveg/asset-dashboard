import { and, between, gte, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { jstDateOf } from "../domain/calendar.ts";
import type { Db } from "../index.ts";
import {
  accounts,
  assetHistory,
  assetSnapshots,
  cardWithdrawals,
  holdings,
  holdingSnapshots,
  liabilitySnapshots,
  transactions,
} from "../schema.ts";
import type { ScrapeResult } from "../types.ts";

const D1_MAX_BOUND_PARAMETERS = 100;

// Saves the result in one D1 batch, so it lands whole or not at all. Saving
// the same result again leaves the same rows. A card withdrawal is keyed by
// its statement, so a statement whose date moves keeps one row. For each card
// in accounts, a stored statement dated on or after fetchedAt's date in JST
// that the result leaves out is deleted. Each asset history date the result
// lists replaces that date's stored categories whole. A liability list
// replaces the stored list of its date, even when it is empty. Within each
// period of cashFlowCoverage, a stored transaction of a covered account that
// the result leaves out is deleted; no other transaction is.
export async function saveScrapeResult(db: Db, result: ScrapeResult): Promise<void> {
  const transactionRows = result.transactions.map(
    ({ accountExternalId, counterpartAccountExternalId, ...row }) => ({
      ...row,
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
    ...result.cashFlowCoverage.periods.map(({ start, end }) =>
      db
        .delete(transactions)
        .where(
          and(
            between(transactions.date, start, end),
            sql`${transactions.accountId} in (select ${accounts.id} from ${accounts} where ${accounts.externalId} in (select value from json_each(${coveredAccounts})))`,
            sql`${transactions.externalId} not in (select value from json_each(${listedTransactions}))`,
          ),
        ),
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
  ];

  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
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
