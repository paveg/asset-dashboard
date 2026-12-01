import { and, eq, sql, sum } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { assetSnapshots, holdings, holdingSnapshots } from "../schema.ts";
import {
  yearMonthSchema,
  yenSchema,
  type InvestmentHistoryPoint,
  type IsoDate,
  type NetWorthHistoryPoint,
  type YearMonth,
} from "../types.ts";

// Both histories list the latest `months` months that have a snapshot,
// oldest first. Each point sums every account's last snapshot in or before
// that month, so an account that a month's last scrape missed still counts.
// date is the newest snapshot date summed and oldestDate the oldest.

export async function getInvestmentHistory(
  db: Db,
  months: number,
): Promise<InvestmentHistoryPoint[]> {
  const monthEnds = db
    .select({
      accountId: holdings.accountId,
      date: sql<IsoDate>`max(${holdingSnapshots.date})`.as("month_end"),
    })
    .from(holdingSnapshots)
    .innerJoin(holdings, eq(holdings.id, holdingSnapshots.holdingId))
    .groupBy(holdings.accountId, monthOf(holdingSnapshots.date))
    .as("month_ends");
  const rows = await db
    .select({
      accountId: monthEnds.accountId,
      date: monthEnds.date,
      value: sum(holdingSnapshots.value).mapWith(Number),
      cost: sum(holdingSnapshots.cost).mapWith(Number),
    })
    .from(monthEnds)
    .innerJoin(holdings, eq(holdings.accountId, monthEnds.accountId))
    .innerJoin(
      holdingSnapshots,
      and(eq(holdingSnapshots.holdingId, holdings.id), eq(holdingSnapshots.date, monthEnds.date)),
    )
    .groupBy(monthEnds.accountId, holdingSnapshots.date);
  return asOfEachMonth(rows, months).map(({ month, rows: accounts }) => ({
    month,
    ...dateRangeOf(accounts),
    value: sumOf(accounts.map((row) => row.value)),
    cost: sumOf(accounts.map((row) => row.cost)),
  }));
}

export async function getNetWorthHistory(db: Db, months: number): Promise<NetWorthHistoryPoint[]> {
  const monthEnds = db
    .select({
      accountId: assetSnapshots.accountId,
      date: sql<IsoDate>`max(${assetSnapshots.date})`.as("month_end"),
    })
    .from(assetSnapshots)
    .groupBy(assetSnapshots.accountId, monthOf(assetSnapshots.date))
    .as("month_ends");
  const rows = await db
    .select({
      accountId: monthEnds.accountId,
      date: monthEnds.date,
      total: sum(assetSnapshots.amount).mapWith(Number),
    })
    .from(monthEnds)
    .innerJoin(
      assetSnapshots,
      and(
        eq(assetSnapshots.accountId, monthEnds.accountId),
        eq(assetSnapshots.date, monthEnds.date),
      ),
    )
    .groupBy(monthEnds.accountId, assetSnapshots.date);
  return asOfEachMonth(rows, months).map(({ month, rows: accounts }) => ({
    month,
    ...dateRangeOf(accounts),
    total: sumOf(accounts.map((row) => row.total)),
  }));
}

type AccountMonthEnd = { accountId: number; date: IsoDate };

// rows holds one month end per account and month. Walks them in date order
// and keeps each account's latest, so every month carries forward the
// accounts that have no snapshot in it.
function asOfEachMonth<T extends AccountMonthEnd>(
  rows: T[],
  months: number,
): { month: YearMonth; rows: T[] }[] {
  const points: { month: YearMonth; rows: T[] }[] = [];
  const latest = new Map<number, T>();
  for (const row of rows.toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    latest.set(row.accountId, row);
    const month = yearMonthOf(row.date);
    const last = points.at(-1);
    if (last?.month === month) last.rows = [...latest.values()];
    else points.push({ month, rows: [...latest.values()] });
  }
  return points.slice(-months);
}

function dateRangeOf(rows: AccountMonthEnd[]): { date: IsoDate; oldestDate: IsoDate } {
  const dates = rows.map((row) => row.date);
  return {
    date: dates.reduce((a, b) => (a < b ? b : a)),
    oldestDate: dates.reduce((a, b) => (a < b ? a : b)),
  };
}

function sumOf(amounts: number[]) {
  return v.parse(
    yenSchema,
    amounts.reduce((total, amount) => total + amount, 0),
  );
}

function monthOf(date: typeof assetSnapshots.date | typeof holdingSnapshots.date) {
  return sql`substr(${date}, 1, 7)`;
}

function yearMonthOf(date: IsoDate): YearMonth {
  return v.parse(yearMonthSchema, date.slice(0, 7));
}
