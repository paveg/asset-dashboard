import { desc, eq, sql } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { accounts, holdings, holdingSnapshots } from "../schema.ts";
import { yenSchema, type HoldingsSummary, type Yen } from "../types.ts";

// The holdings on the latest snapshot date. The total daily change sums the
// holdings that report one, and is null when none does.
export async function getHoldings(db: Db): Promise<HoldingsSummary | null> {
  const rows = await db
    .select({
      date: holdingSnapshots.date,
      externalId: holdings.externalId,
      name: holdings.name,
      kind: holdings.kind,
      account: { externalId: accounts.externalId, name: accounts.name, institution: accounts.institution },
      value: holdingSnapshots.value,
      cost: holdingSnapshots.cost,
      dailyChange: holdingSnapshots.dailyChange,
    })
    .from(holdingSnapshots)
    .innerJoin(holdings, eq(holdings.id, holdingSnapshots.holdingId))
    .innerJoin(accounts, eq(accounts.id, holdings.accountId))
    .where(
      eq(holdingSnapshots.date, sql`(select max(${holdingSnapshots.date}) from ${holdingSnapshots})`),
    )
    .orderBy(desc(holdingSnapshots.value), holdings.externalId);

  const [first] = rows;
  if (!first) return null;
  const value = sumOf(rows.map((row) => row.value));
  const cost = sumOf(rows.map((row) => row.cost));
  const dailyChanges = rows.flatMap((row) => (row.dailyChange === null ? [] : [row.dailyChange]));
  return {
    date: first.date,
    total: {
      value,
      cost,
      gain: v.parse(yenSchema, value - cost),
      gainRate: rateOf(value - cost, cost),
      dailyChange: dailyChanges.length === 0 ? null : sumOf(dailyChanges),
    },
    holdings: rows.map(({ date: _date, ...row }) => ({
      ...row,
      gain: v.parse(yenSchema, row.value - row.cost),
      gainRate: rateOf(row.value - row.cost, row.cost),
      weight: rateOf(row.value, value) ?? 0,
    })),
  };
}

function sumOf(amounts: Yen[]): Yen {
  return v.parse(yenSchema, amounts.reduce((sum, amount) => sum + amount, 0));
}

function rateOf(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}
