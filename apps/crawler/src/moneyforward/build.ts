import { jstDateOf } from "@asset-dashboard/db/domain/calendar";
import {
  scrapeResultSchema,
  type ACCOUNT_TYPES,
  type ScrapeResult,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import {
  parseAccountList,
  parseAssetHistory,
  parseCardWithdrawals,
  parseCashFlowPage,
  parseLiabilities,
  parsePortfolio,
  type HoldingRow,
} from "./parse.ts";

type Input = v.InferInput<typeof scrapeResultSchema>;

// The HTML of each page a run reads, as the browser rendered it.
export type RawPages = {
  home: string;
  portfolio: string;
  history: string;
  liability: string;
  cashFlowMonths: string[];
  cardDetails: { mfId: string; html: string }[];
};

// What the result leaves out, as counts only.
export type Skipped = {
  accountsByCategory: Record<string, number>;
  excludedTransactions: number;
  transactionsOfUnknownAccounts: number;
  assetRowsOfUnknownAccounts: number;
  cardsWithoutWithdrawal: number;
  historyDatesAfterToday: number;
};

// MoneyForward's account categories that map to an account type here. Other
// categories (ポイント, 電子マネー, 通販, ...) are skipped.
const ACCOUNT_TYPE_BY_CATEGORY: Record<string, (typeof ACCOUNT_TYPES)[number]> = {
  銀行: "bank",
  カード: "card",
  証券: "securities",
};

export function externalIdOf(mfId: string): string {
  return `mf-${mfId}`;
}

export function cardMfIds(homeHtml: string): string[] {
  return parseAccountList(homeHtml)
    .filter((account) => ACCOUNT_TYPE_BY_CATEGORY[account.category] === "card")
    .map((account) => account.mfId);
}

export function buildScrapeResult(
  pages: RawPages,
  fetchedAt: string,
): { result: ScrapeResult; skipped: Skipped } {
  const skipped: Skipped = {
    accountsByCategory: {},
    excludedTransactions: 0,
    transactionsOfUnknownAccounts: 0,
    assetRowsOfUnknownAccounts: 0,
    cardsWithoutWithdrawal: 0,
    historyDatesAfterToday: 0,
  };

  const accounts: Input["accounts"] = [];
  for (const account of parseAccountList(pages.home)) {
    const type = ACCOUNT_TYPE_BY_CATEGORY[account.category];
    if (!type) {
      skipped.accountsByCategory[account.category] =
        (skipped.accountsByCategory[account.category] ?? 0) + 1;
      continue;
    }
    accounts.push({
      externalId: externalIdOf(account.mfId),
      name: account.name,
      institution: account.name,
      type,
    });
  }

  const kept = new Set(accounts.map((account) => account.externalId));
  // Rows on /cf name their account only by its registered name. A name that
  // two accounts share matches neither.
  const byName = new Map<string, string | null>();
  for (const account of accounts) {
    byName.set(account.name, byName.has(account.name) ? null : account.externalId);
  }
  const accountOf = (mfId: string | null, name: string): string | null => {
    if (mfId) return kept.has(externalIdOf(mfId)) ? externalIdOf(mfId) : null;
    return byName.get(name) ?? null;
  };

  const transactions = new Map<string, Input["transactions"][number]>();
  for (const html of pages.cashFlowMonths) {
    for (const row of parseCashFlowPage(html).transactions) {
      // MoneyForward leaves a transfer out of its totals (計算対象外) once
      // its other side is set, as with every 口座振替 to a card on the live
      // page. Its link to the other account is still needed, and totals
      // leave transfers out anyway.
      if (row.excluded && !row.isTransfer) {
        skipped.excludedTransactions++;
        continue;
      }
      const accountExternalId = accountOf(null, row.accountName);
      if (!accountExternalId) {
        skipped.transactionsOfUnknownAccounts++;
        continue;
      }
      transactions.set(row.mfId, {
        externalId: externalIdOf(row.mfId),
        accountExternalId,
        date: row.date,
        amount: row.amount,
        categoryMajor: row.categoryMajor,
        categoryMinor: row.categoryMinor,
        description: row.description,
        isTransfer: row.isTransfer,
        counterpartAccountExternalId:
          row.counterpartName === null ? null : accountOf(null, row.counterpartName),
      });
    }
  }

  const today = jstDateOf(new Date(fetchedAt));
  const portfolio = parsePortfolio(pages.portfolio);
  const snapshots = new Map<
    string,
    { accountExternalId: string; category: string; amount: number }
  >();
  for (const row of portfolio.assets) {
    const accountExternalId = accountOf(row.accountMfId, row.institution);
    if (!accountExternalId) {
      skipped.assetRowsOfUnknownAccounts++;
      continue;
    }
    const key = `${accountExternalId} ${row.category}`;
    const amount = (snapshots.get(key)?.amount ?? 0) + row.balance;
    snapshots.set(key, { accountExternalId, category: row.category, amount });
  }

  // One holding per account, kind and security. The same fund held in two
  // sub-accounts (NISA and taxable) is summed.
  const holdings = new Map<
    string,
    {
      accountExternalId: string;
      row: HoldingRow;
      value: number;
      cost: number;
      daily: number | null;
    }
  >();
  for (const row of portfolio.holdings) {
    const accountExternalId = accountOf(row.accountMfId, row.institution);
    if (!accountExternalId) continue;
    const key = `${accountExternalId}-${row.kind}-${row.code ?? row.name}`;
    const cost = row.value - (row.gain ?? 0);
    const previous = holdings.get(key);
    holdings.set(
      key,
      previous
        ? {
            ...previous,
            value: previous.value + row.value,
            cost: previous.cost + cost,
            daily:
              previous.daily === null || row.dailyChange === null
                ? null
                : previous.daily + row.dailyChange,
          }
        : { accountExternalId, row, value: row.value, cost, daily: row.dailyChange },
    );
  }

  const cardWithdrawals: Input["cardWithdrawals"] = [];
  for (const { mfId, html } of pages.cardDetails) {
    const cardAccountExternalId = externalIdOf(mfId);
    if (!kept.has(cardAccountExternalId)) continue;
    const byStatement = new Map<string, Input["cardWithdrawals"][number]>();
    for (const withdrawal of parseCardWithdrawals(html)) {
      if (!byStatement.has(withdrawal.statementMonth)) {
        byStatement.set(withdrawal.statementMonth, { cardAccountExternalId, ...withdrawal });
      }
    }
    if (byStatement.size === 0) skipped.cardsWithoutWithdrawal++;
    cardWithdrawals.push(...byStatement.values());
  }

  // A month end also listed as a daily date ("2026-11月末" and "2026-11-30")
  // keeps the daily row, which comes first. A month end past today has not
  // happened yet.
  const assetHistory = new Map<string, Input["assetHistory"]>();
  for (const { date, categories } of parseAssetHistory(pages.history)) {
    if (date > today) {
      skipped.historyDatesAfterToday++;
      continue;
    }
    if (!assetHistory.has(date)) {
      assetHistory.set(
        date,
        categories.map((row) => ({ date, ...row })),
      );
    }
  }

  const result = v.parse(scrapeResultSchema, {
    fetchedAt,
    accounts,
    transactions: [...transactions.values()],
    snapshots: [...snapshots.values()].map((row) => ({ ...row, date: today })),
    holdings: [...holdings.entries()].map(([key, holding]) => ({
      externalId: key,
      accountExternalId: holding.accountExternalId,
      name: holding.row.name,
      kind: holding.row.kind,
    })),
    holdingSnapshots: [...holdings.entries()].map(([key, holding]) => ({
      holdingExternalId: key,
      date: today,
      value: holding.value,
      cost: holding.cost,
      dailyChange: holding.daily,
    })),
    cardWithdrawals,
    assetHistory: [...assetHistory.values()].flat(),
    liabilities: { date: today, items: parseLiabilities(pages.liability) },
  });
  return { result, skipped };
}
