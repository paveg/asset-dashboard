import { and, desc, eq, sql } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { accounts, holdings, holdingSnapshots } from "../schema.ts";
import { yenSchema, type HoldingsSummary, type IsoDate, type Yen } from "../types.ts";

// The holdings on each account's latest snapshot date, so an account scraped
// a day earlier than another still counts. A holding missing from its
// account's latest date was sold. Each holding carries its date, and the
// summary date is the newest. The total daily change sums the holdings that
// report one, and is null when none does.
export async function getHoldings(db: Db): Promise<HoldingsSummary | null> {
  const latest = db
    .select({
      accountId: holdings.accountId,
      date: sql<IsoDate>`max(${holdingSnapshots.date})`.as("latest_date"),
    })
    .from(holdingSnapshots)
    .innerJoin(holdings, eq(holdings.id, holdingSnapshots.holdingId))
    .groupBy(holdings.accountId)
    .as("latest");
  const rows = await db
    .select({
      date: holdingSnapshots.date,
      externalId: holdings.externalId,
      name: holdings.name,
      kind: holdings.kind,
      account: {
        externalId: accounts.externalId,
        name: accounts.name,
        institution: accounts.institution,
      },
      value: holdingSnapshots.value,
      cost: holdingSnapshots.cost,
      dailyChange: holdingSnapshots.dailyChange,
    })
    .from(holdingSnapshots)
    .innerJoin(holdings, eq(holdings.id, holdingSnapshots.holdingId))
    .innerJoin(accounts, eq(accounts.id, holdings.accountId))
    .innerJoin(
      latest,
      and(eq(latest.accountId, holdings.accountId), eq(latest.date, holdingSnapshots.date)),
    )
    .orderBy(desc(holdingSnapshots.value), holdings.externalId);

  if (rows.length === 0) return null;
  const value = sumOf(rows.map((row) => row.value));
  const cost = sumOf(rows.map((row) => row.cost));
  const dailyChanges = rows.flatMap((row) => (row.dailyChange === null ? [] : [row.dailyChange]));
  return {
    date: rows.map((row) => row.date).reduce((a, b) => (a < b ? b : a)),
    total: {
      value,
      cost,
      gain: v.parse(yenSchema, value - cost),
      gainRate: rateOf(value - cost, cost),
      dailyChange: dailyChanges.length === 0 ? null : sumOf(dailyChanges),
    },
    holdings: rows.map((row) => ({
      ...row,
      gain: v.parse(yenSchema, row.value - row.cost),
      gainRate: rateOf(row.value - row.cost, row.cost),
      weight: rateOf(row.value, value) ?? 0,
    })),
  };
}

function sumOf(amounts: Yen[]): Yen {
  return v.parse(
    yenSchema,
    amounts.reduce((sum, amount) => sum + amount, 0),
  );
}

function rateOf(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}
