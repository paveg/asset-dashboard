import { desc, inArray, max, sql, sum } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { assetSnapshots, holdingSnapshots } from "../schema.ts";
import {
  yearMonthSchema,
  yenSchema,
  type InvestmentHistoryPoint,
  type IsoDate,
  type NetWorthHistoryPoint,
} from "../types.ts";

// Both histories take the last snapshot date of each of the latest `months`
// months that have a snapshot, oldest first.

export async function getInvestmentHistory(
  db: Db,
  months: number,
): Promise<InvestmentHistoryPoint[]> {
  const monthEnds = db
    .select({ date: max(holdingSnapshots.date) })
    .from(holdingSnapshots)
    .groupBy(monthOf(holdingSnapshots.date))
    .orderBy(desc(max(holdingSnapshots.date)))
    .limit(months);
  const rows = await db
    .select({
      date: holdingSnapshots.date,
      value: sum(holdingSnapshots.value).mapWith(Number),
      cost: sum(holdingSnapshots.cost).mapWith(Number),
    })
    .from(holdingSnapshots)
    .where(inArray(holdingSnapshots.date, monthEnds))
    .groupBy(holdingSnapshots.date)
    .orderBy(holdingSnapshots.date);
  return rows.map((row) => ({
    month: yearMonthOf(row.date),
    date: row.date,
    value: v.parse(yenSchema, row.value),
    cost: v.parse(yenSchema, row.cost),
  }));
}

export async function getNetWorthHistory(db: Db, months: number): Promise<NetWorthHistoryPoint[]> {
  const monthEnds = db
    .select({ date: max(assetSnapshots.date) })
    .from(assetSnapshots)
    .groupBy(monthOf(assetSnapshots.date))
    .orderBy(desc(max(assetSnapshots.date)))
    .limit(months);
  const rows = await db
    .select({ date: assetSnapshots.date, total: sum(assetSnapshots.amount).mapWith(Number) })
    .from(assetSnapshots)
    .where(inArray(assetSnapshots.date, monthEnds))
    .groupBy(assetSnapshots.date)
    .orderBy(assetSnapshots.date);
  return rows.map((row) => ({
    month: yearMonthOf(row.date),
    date: row.date,
    total: v.parse(yenSchema, row.total),
  }));
}

function monthOf(date: typeof assetSnapshots.date | typeof holdingSnapshots.date) {
  return sql`substr(${date}, 1, 7)`;
}

function yearMonthOf(date: IsoDate) {
  return v.parse(yearMonthSchema, date.slice(0, 7));
}
