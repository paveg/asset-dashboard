import { and, desc, eq, max, sql } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { assetSnapshots, cashFlowReads } from "../schema.ts";
import { yenSchema, type IsoDate, type LatestAssets } from "../types.ts";

// Totals each category over every account's latest snapshot, so an account
// scraped a day earlier than another still counts.
export async function getLatestAssets(db: Db): Promise<LatestAssets | null> {
  const latest = db
    .select({
      accountId: assetSnapshots.accountId,
      date: sql<IsoDate>`max(${assetSnapshots.date})`.as("latest_date"),
    })
    .from(assetSnapshots)
    .groupBy(assetSnapshots.accountId)
    .as("latest");
  const amountSum = sql<number>`sum(${assetSnapshots.amount})`;
  const rows = await db
    .select({
      category: assetSnapshots.category,
      amount: amountSum,
      date: sql<IsoDate>`max(${assetSnapshots.date})`,
      oldestDate: sql<IsoDate>`min(${assetSnapshots.date})`,
    })
    .from(assetSnapshots)
    .innerJoin(
      latest,
      and(eq(latest.accountId, assetSnapshots.accountId), eq(latest.date, assetSnapshots.date)),
    )
    .groupBy(assetSnapshots.category)
    .orderBy(desc(amountSum));

  if (rows.length === 0) return null;
  return {
    date: rows.map((row) => row.date).reduce((a, b) => (a < b ? b : a)),
    oldestDate: rows.map((row) => row.oldestDate).reduce((a, b) => (a < b ? a : b)),
    total: v.parse(
      yenSchema,
      rows.reduce((total, row) => total + row.amount, 0),
    ),
    byCategory: rows.map((row) => ({
      category: row.category,
      amount: v.parse(yenSchema, row.amount),
    })),
  };
}

export async function getCashFlowFreshness(db: Db) {
  const [row] = await db.select({ fetchedAt: max(cashFlowReads.fetchedAt) }).from(cashFlowReads);
  return { fetchedAt: row?.fetchedAt ?? null };
}
