import { sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { Db } from "../index.ts";
import { accounts, assetSnapshots, transactions } from "../schema.ts";
import type { ScrapeResult } from "../types.ts";

const D1_MAX_BOUND_PARAMETERS = 100;

export async function saveScrapeResult(db: Db, result: ScrapeResult): Promise<void> {
  const transactionRows = result.transactions.map(({ accountExternalId, ...row }) => ({
    ...row,
    accountId: accountIdOf(accountExternalId),
  }));
  const snapshotRows = result.snapshots.map(({ accountExternalId, ...row }) => ({
    ...row,
    accountId: accountIdOf(accountExternalId),
  }));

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
  ];

  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

function accountIdOf(accountExternalId: string) {
  return sql<number>`(select ${accounts.id} from ${accounts} where ${accounts.externalId} = ${accountExternalId})`;
}

function excluded(column: SQLiteColumn) {
  return sql.raw(`excluded."${column.name}"`);
}

function chunkByBoundParameters<T extends object>(rows: T[]): T[][] {
  const [first] = rows;
  if (!first) return [];
  const size = Math.floor(D1_MAX_BOUND_PARAMETERS / Object.keys(first).length);
  const chunks: T[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    chunks.push(rows.slice(start, start + size));
  }
  return chunks;
}
