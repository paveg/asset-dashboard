import { addMonths, dayInMonth, endOfMonth, monthOf } from "@asset-dashboard/db/domain/calendar";
import type { IsoDate, ScrapeResult, YearMonth } from "@asset-dashboard/db/types";

type Period = ScrapeResult["cashFlowCoverage"]["periods"][number];

// One ingest request per calendar month that has a transaction or that a /cf
// period read covers, newest first, so each POST stays small. Each part
// carries the month's transactions and the read periods cut to the month, so
// the transactions it marks missing are of that month alone, and a month whose
// rows are all gone still gets a part. Every part carries all accounts and card
// withdrawals: ingest deletes a card's upcoming withdrawals that a result
// naming the card leaves out. The newest part also carries the snapshots,
// holdings, asset history, and liabilities, so each lands once per run.
export function splitByMonth(result: ScrapeResult): ScrapeResult[] {
  const { periods } = result.cashFlowCoverage;
  const months = [
    ...new Set([
      ...result.transactions.map((row) => monthOf(row.date)),
      ...periods.flatMap(monthsOf),
    ]),
  ]
    .toSorted()
    .toReversed();
  if (months.length === 0) return [result];
  return months.map((month, index) => ({
    ...result,
    transactions: result.transactions.filter((row) => row.date.startsWith(month)),
    cashFlowCoverage: {
      ...result.cashFlowCoverage,
      periods: periods.flatMap((period) => cutTo(period, month)),
    },
    ...(index === 0
      ? {}
      : {
          snapshots: [],
          holdings: [],
          holdingSnapshots: [],
          assetHistory: [],
          liabilities: null,
        }),
  }));
}

function monthsOf({ start, end }: Period): YearMonth[] {
  const months: YearMonth[] = [];
  for (let month = monthOf(start); month <= monthOf(end); month = addMonths(month, 1)) {
    months.push(month);
  }
  return months;
}

function cutTo({ start, end }: Period, month: YearMonth): Period[] {
  const first: IsoDate = dayInMonth(month, 1);
  const last = endOfMonth(first);
  const cut = { start: start > first ? start : first, end: end < last ? end : last };
  return cut.start <= cut.end ? [cut] : [];
}

// What a dry run prints: counts and date ranges, never a name or an amount.
export function summarize(result: ScrapeResult, requests: number) {
  return {
    event: "dry-run",
    fetchedAt: result.fetchedAt,
    accounts: {
      count: result.accounts.length,
      byType: countBy(result.accounts, (row) => row.type),
    },
    transactions: {
      count: result.transactions.length,
      transfers: result.transactions.filter((row) => row.isTransfer).length,
      excluded: result.transactions.filter((row) => row.excluded).length,
      transfersWithCounterpart: result.transactions.filter(
        (row) => row.counterpartAccountExternalId !== null,
      ).length,
      byMonth: countBy(result.transactions, (row) => row.date.slice(0, 7)),
      dates: range(result.transactions.map((row) => row.date)),
    },
    cashFlowCoverage: {
      accounts: result.cashFlowCoverage.accountExternalIds.length,
      periods: result.cashFlowCoverage.periods,
    },
    snapshots: {
      count: result.snapshots.length,
      dates: range(result.snapshots.map((row) => row.date)),
    },
    holdings: { count: result.holdings.length },
    holdingSnapshots: {
      count: result.holdingSnapshots.length,
      dates: range(result.holdingSnapshots.map((row) => row.date)),
    },
    cardWithdrawals: {
      count: result.cardWithdrawals.length,
      confirmed: result.cardWithdrawals.filter((row) => row.confirmed).length,
      statementMonths: range(result.cardWithdrawals.map((row) => row.statementMonth)),
      dates: range(result.cardWithdrawals.map((row) => row.date)),
    },
    assetHistory: {
      count: result.assetHistory.length,
      dateCount: new Set(result.assetHistory.map((row) => row.date)).size,
      dates: range(result.assetHistory.map((row) => row.date)),
    },
    liabilities: result.liabilities && {
      date: result.liabilities.date,
      count: result.liabilities.items.length,
    },
    ingestRequests: requests,
  };
}

function countBy<T>(rows: T[], key: (row: T) => string): Record<string, number> {
  return Object.fromEntries(
    Object.entries(Object.groupBy(rows, key)).map(([group, members]) => [
      group,
      members?.length ?? 0,
    ]),
  );
}

function range(values: string[]): { from: string; to: string } | null {
  const sorted = values.toSorted();
  const [from] = sorted;
  const to = sorted.at(-1);
  return from && to ? { from, to } : null;
}
