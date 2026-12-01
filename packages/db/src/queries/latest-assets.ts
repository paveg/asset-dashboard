import { desc, eq, sql } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { assetSnapshots } from "../schema.ts";
import { yenSchema, type LatestAssets } from "../types.ts";

export async function getLatestAssets(db: Db): Promise<LatestAssets | null> {
  const amountSum = sql<number>`sum(${assetSnapshots.amount})`;
  const rows = await db
    .select({ date: assetSnapshots.date, category: assetSnapshots.category, amount: amountSum })
    .from(assetSnapshots)
    .where(
      eq(assetSnapshots.date, sql`(select max(${assetSnapshots.date}) from ${assetSnapshots})`),
    )
    .groupBy(assetSnapshots.date, assetSnapshots.category)
    .orderBy(desc(amountSum));

  const [first] = rows;
  if (!first) return null;
  return {
    date: first.date,
    total: v.parse(yenSchema, rows.reduce((total, row) => total + row.amount, 0)),
    byCategory: rows.map((row) => ({
      category: row.category,
      amount: v.parse(yenSchema, row.amount),
    })),
  };
}
