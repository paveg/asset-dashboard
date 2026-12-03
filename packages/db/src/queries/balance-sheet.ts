import { asc, desc, inArray, max } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { assetHistory, liabilitySnapshots } from "../schema.ts";
import { yenSchema, type BalanceSheet } from "../types.ts";

// Assets are the asset history's categories on its latest date, liabilities
// the liability list stored for its own latest date. Each list comes largest
// first, and liabilities of equal amount keep their page order.
export async function getBalanceSheet(db: Db): Promise<BalanceSheet> {
  const assetRows = await db
    .select()
    .from(assetHistory)
    .where(
      inArray(assetHistory.date, db.select({ date: max(assetHistory.date) }).from(assetHistory)),
    )
    .orderBy(desc(assetHistory.amount), asc(assetHistory.category));
  const [latestLiabilities] = await db
    .select()
    .from(liabilitySnapshots)
    .orderBy(desc(liabilitySnapshots.date))
    .limit(1);
  const liabilityItems = (latestLiabilities?.items ?? []).toSorted((a, b) => b.amount - a.amount);

  const byCategory = new Map<string, BalanceSheet["liabilities"]["byCategory"][number]>();
  for (const { category, name, institution, amount } of liabilityItems) {
    const group = byCategory.get(category) ?? { category, total: yen(0), items: [] };
    group.total = yen(group.total + amount);
    group.items.push({ name, institution, amount });
    byCategory.set(category, group);
  }

  const assetTotal = yen(sumOf(assetRows));
  const liabilityTotal = yen(sumOf(liabilityItems));
  return {
    assets: {
      date: assetRows[0]?.date ?? null,
      total: assetTotal,
      byCategory: assetRows.map(({ category, amount }) => ({ category, amount })),
    },
    liabilities: {
      date: latestLiabilities?.date ?? null,
      total: liabilityTotal,
      byCategory: [...byCategory.values()].toSorted((a, b) => b.total - a.total),
    },
    netWorth: yen(assetTotal - liabilityTotal),
  };
}

function sumOf(rows: { amount: number }[]) {
  return rows.reduce((total, row) => total + row.amount, 0);
}

function yen(amount: number) {
  return v.parse(yenSchema, amount);
}
