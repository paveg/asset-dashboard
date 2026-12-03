import { scrapeResultSchema } from "@asset-dashboard/db/types";
import * as v from "valibot";
import type { Source } from "./source.ts";

// A scrape taken on 2026-12-01 JST: twelve month ends of balances and
// holdings, and the December card withdrawals. With the config from
// seed-dev-config.ts, サンプル銀行 falls below its floor on 12-10 and
// サンプルネット銀行 can cover it.

const FETCHED_AT = "2026-12-01T09:00:00+09:00";

const accounts = [
  { externalId: "fixture-bank", name: "普通預金", institution: "サンプル銀行", type: "bank" },
  {
    externalId: "fixture-bank-b",
    name: "普通預金",
    institution: "サンプルネット銀行",
    type: "bank",
  },
  { externalId: "fixture-card", name: "メインカード", institution: "サンプルカード", type: "card" },
  {
    externalId: "fixture-card-b",
    name: "サブカード",
    institution: "サンプルネットカード",
    type: "card",
  },
  {
    externalId: "fixture-securities",
    name: "NISA口座",
    institution: "サンプル証券",
    type: "securities",
  },
] as const;

// 2025-12 through 2026-11, each with its last day.
const months = Array.from({ length: 12 }, (_, index) => {
  const monthEnd = new Date(Date.UTC(2025, 12 + index, 0)).toISOString().slice(0, 10);
  return { month: monthEnd.slice(0, 7), monthEnd };
});

const monthlyTransactions = [
  {
    key: "salary",
    day: "25",
    account: "fixture-bank",
    amount: 320_000,
    major: "収入",
    minor: "給与",
    description: "給与 サンプル株式会社",
  },
  {
    key: "rent",
    day: "27",
    account: "fixture-bank",
    amount: -95_000,
    major: "住宅",
    minor: "家賃",
    description: "家賃",
  },
  {
    key: "electricity",
    day: "15",
    account: "fixture-bank",
    amount: -7_800,
    major: "水道・光熱費",
    minor: "電気代",
    description: "電気料金",
  },
  {
    key: "supermarket-1",
    day: "03",
    account: "fixture-card",
    amount: -6_420,
    major: "食費",
    minor: "食料品",
    description: "サンプルマート",
  },
  {
    key: "supermarket-2",
    day: "17",
    account: "fixture-card",
    amount: -5_980,
    major: "食費",
    minor: "食料品",
    description: "サンプルマート",
  },
  {
    key: "cafe",
    day: "09",
    account: "fixture-card",
    amount: -1_650,
    major: "食費",
    minor: "カフェ",
    description: "サンプルカフェ",
  },
  {
    key: "dinner",
    day: "21",
    account: "fixture-card",
    amount: -12_800,
    major: "食費",
    minor: "外食",
    description: "居酒屋",
  },
  {
    key: "nisa",
    day: "26",
    account: "fixture-bank",
    amount: -50_000,
    major: "振替",
    minor: null,
    description: "サンプル証券へ振替",
    transfer: true,
    counterpart: "fixture-securities",
  },
];

const bankBalances = {
  "fixture-bank": [
    612_300, 574_800, 541_200, 598_700, 553_900, 520_400, 587_100, 542_600, 509_800, 561_300,
    523_700, 488_600,
  ],
  "fixture-bank-b": [
    452_000, 468_500, 485_000, 501_500, 518_000, 534_500, 551_000, 567_500, 584_000, 600_500,
    616_000, 631_400,
  ],
};

// cost grows by `monthly` each month. The gain rate drifts by `trend` a month
// and swings by `swing`. A holding without dailyChange reports null.
const holdings = [
  {
    externalId: "fixture-fund-world",
    name: "サンプル全世界株式インデックス",
    kind: "投資信託",
    cost: 600_000,
    monthly: 30_000,
    trend: 0.012,
    swing: 0.03,
    dailyChange: true,
  },
  {
    externalId: "fixture-fund-us",
    name: "サンプル米国株式500インデックス",
    kind: "投資信託",
    cost: 400_000,
    monthly: 20_000,
    trend: 0.015,
    swing: 0.04,
    dailyChange: true,
  },
  {
    externalId: "fixture-fund-bond",
    name: "サンプル先進国債券インデックス",
    kind: "投資信託",
    cost: 150_000,
    monthly: 0,
    trend: 0.001,
    swing: 0.01,
    dailyChange: false,
  },
  {
    externalId: "fixture-stock-auto",
    name: "サンプル自動車",
    kind: "株式",
    cost: 210_000,
    monthly: 0,
    trend: 0.004,
    swing: 0.08,
    dailyChange: true,
  },
] as const;

const holdingSnapshots = months.flatMap(({ monthEnd }, index) =>
  holdings.map((holding, order) => {
    const cost = holding.cost + index * holding.monthly;
    const gainRate = holding.trend * (index + 1) + holding.swing * Math.sin(index * 1.3 + order);
    const value = Math.round(cost * (1 + gainRate));
    return {
      holdingExternalId: holding.externalId,
      kind: holding.kind,
      date: monthEnd,
      value,
      cost,
      dailyChange: holding.dailyChange
        ? Math.round(value * 0.006 * Math.sin(index * 2.1 + order))
        : null,
    };
  }),
);

const securitiesSnapshots = months.flatMap(({ monthEnd }) =>
  ["投資信託", "株式"].map((kind) => ({
    accountExternalId: "fixture-securities",
    date: monthEnd,
    category: kind === "株式" ? "株式(現物)" : kind,
    amount: holdingSnapshots
      .filter((snapshot) => snapshot.date === monthEnd && snapshot.kind === kind)
      .reduce((sum, snapshot) => sum + snapshot.value, 0),
  })),
);

const snapshots = [
  ...Object.entries(bankBalances).flatMap(([accountExternalId, balances]) =>
    months.map(({ monthEnd }, index) => ({
      accountExternalId,
      date: monthEnd,
      category: "預金・現金",
      amount: balances[index] ?? 0,
    })),
  ),
  ...securitiesSnapshots,
];

// MoneyForward's own totals for the same month ends.
const assetHistory = new Map<string, { date: string; category: string; amount: number }>();
for (const { date, category, amount } of snapshots) {
  const key = `${date} ${category}`;
  assetHistory.set(key, { date, category, amount: (assetHistory.get(key)?.amount ?? 0) + amount });
}

// Each card withdraws a month's statement in the following month.
const cardWithdrawals = [
  {
    cardAccountExternalId: "fixture-card",
    statementMonth: "2026-10",
    date: "2026-11-10",
    amount: 398_200,
    confirmed: true,
  },
  {
    cardAccountExternalId: "fixture-card-b",
    statementMonth: "2026-10",
    date: "2026-11-27",
    amount: 41_300,
    confirmed: true,
  },
  {
    cardAccountExternalId: "fixture-card",
    statementMonth: "2026-11",
    date: "2026-12-10",
    amount: 440_400,
    confirmed: true,
  },
  {
    cardAccountExternalId: "fixture-card-b",
    statementMonth: "2026-11",
    date: "2026-12-27",
    amount: 38_500,
    confirmed: false,
  },
];

export const fixtureSource: Source = {
  name: "fixture",
  async fetch() {
    return v.parse(scrapeResultSchema, {
      fetchedAt: FETCHED_AT,
      accounts,
      transactions: months.flatMap(({ month }, index) =>
        monthlyTransactions.map((row) => ({
          externalId: `fixture-${month}-${row.key}`,
          accountExternalId: row.account,
          date: `${month}-${row.day}`,
          amount: row.major === "食費" ? row.amount - index * 400 : row.amount,
          categoryMajor: row.major,
          categoryMinor: row.minor,
          description: row.description,
          isTransfer: row.transfer ?? false,
          counterpartAccountExternalId: row.counterpart ?? null,
        })),
      ),
      snapshots,
      holdings: holdings.map(({ externalId, name, kind }) => ({
        externalId,
        accountExternalId: "fixture-securities",
        name,
        kind,
      })),
      holdingSnapshots: holdingSnapshots.map(({ kind: _kind, ...snapshot }) => snapshot),
      cardWithdrawals,
      assetHistory: [...assetHistory.values()],
      liabilities: {
        date: FETCHED_AT.slice(0, 10),
        items: [
          {
            category: "クレジットカード利用残高",
            name: "ご利用残高",
            institution: "サンプルカード",
            amount: 86_400,
          },
          { category: "その他", name: "ローン", institution: "サンプル銀行", amount: 1_850_000 },
        ],
      },
    });
  },
};
