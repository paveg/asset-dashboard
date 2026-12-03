import { jstDateOf } from "@asset-dashboard/db/domain/calendar";
import {
  COUNTED_ACCOUNT_TYPES,
  scrapeResultSchema,
  type AccountType,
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

// What the result leaves out, as counts only, and the account categories
// stored as other because the table below lacks them.
export type Skipped = {
  otherAccountsByCategory: Record<string, number>;
  transactionsOfUnknownAccounts: number;
  assetRowsOfUnknownAccounts: number;
  cardsWithoutWithdrawal: number;
  historyDatesAfterToday: number;
};

// The headings MoneyForward lists accounts under on its top page.
const ACCOUNT_TYPE_BY_CATEGORY: Record<string, AccountType> = {
  銀行: "bank",
  カード: "card",
  証券: "securities",
  財布: "wallet",
  "電子マネー・プリペイド": "emoney",
  ポイント: "point",
  通販: "ecommerce",
  "暗号資産・FX": "crypto",
  "暗号資産・FX・貴金属": "crypto",
  年金: "pension",
  携帯: "mobile",
  サービス連携: "service",
};

function accountTypeOf(category: string): AccountType {
  return ACCOUNT_TYPE_BY_CATEGORY[category] ?? "other";
}

const COUNTED = new Set<AccountType>(COUNTED_ACCOUNT_TYPES);

export function externalIdOf(mfId: string): string {
  return `mf-${mfId}`;
}

export function cardMfIds(homeHtml: string): string[] {
  return parseAccountList(homeHtml)
    .filter((account) => accountTypeOf(account.category) === "card")
    .map((account) => account.mfId);
}

// Each name's account, or null for a name that two accounts share, which
// matches neither.
function byUniqueName(accounts: Input["accounts"]): Map<string, string | null> {
  const byName = new Map<string, string | null>();
  for (const account of accounts) {
    byName.set(account.name, byName.has(account.name) ? null : account.externalId);
  }
  return byName;
}

export function buildScrapeResult(
  pages: RawPages,
  fetchedAt: string,
): { result: ScrapeResult; skipped: Skipped } {
  const skipped: Skipped = {
    otherAccountsByCategory: {},
    transactionsOfUnknownAccounts: 0,
    assetRowsOfUnknownAccounts: 0,
    cardsWithoutWithdrawal: 0,
    historyDatesAfterToday: 0,
  };

  const accounts: Input["accounts"] = parseAccountList(pages.home).map((account) => {
    const type = accountTypeOf(account.category);
    if (type === "other") {
      skipped.otherAccountsByCategory[account.category] =
        (skipped.otherAccountsByCategory[account.category] ?? 0) + 1;
    }
    return {
      externalId: externalIdOf(account.mfId),
      name: account.name,
      institution: account.name,
      type,
    };
  });

  // The balances, holdings and card withdrawals are read for the counted
  // accounts only, as the totals and the forecast read them.
  const counted = accounts.filter((account) => COUNTED.has(account.type));
  const countedIds = new Set(counted.map((account) => account.externalId));
  const countedByName = byUniqueName(counted);
  const accountOf = (mfId: string | null, name: string): string | null => {
    if (mfId) return countedIds.has(externalIdOf(mfId)) ? externalIdOf(mfId) : null;
    return countedByName.get(name) ?? null;
  };

  // Rows on /cf name their account only by its registered name. A name finds
  // the counted account as it did before the other accounts were kept, and
  // an other account only when no counted account bears the name, so a point
  // account named like a bank takes none of the bank's rows.
  const byName = new Map(countedByName);
  const otherByName = byUniqueName(accounts.filter((account) => !COUNTED.has(account.type)));
  for (const [name, externalId] of otherByName) {
    if (!byName.has(name)) byName.set(name, externalId);
  }

  const transactions = new Map<string, Input["transactions"][number]>();
  const periods = new Map<string, { start: string; end: string }>();
  for (const html of pages.cashFlowMonths) {
    const page = parseCashFlowPage(html);
    periods.set(`${page.start} ${page.end}`, { start: page.start, end: page.end });
    for (const row of page.transactions) {
      const accountExternalId = byName.get(row.accountName) ?? null;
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
        excluded: row.excluded,
        counterpartAccountExternalId:
          row.counterpartName === null ? null : (byName.get(row.counterpartName) ?? null),
      });
    }
  }
  // Every row of a period read is in transactions, except those of an
  // account its name does not find.
  const cashFlowCoverage = {
    accountExternalIds: [...byName.values()].filter((id) => id !== null),
    periods: [...periods.values()],
  };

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
    if (!countedIds.has(cardAccountExternalId)) continue;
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
    cashFlowCoverage,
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
