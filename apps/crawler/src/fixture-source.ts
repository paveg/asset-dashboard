import { scrapeResultSchema } from "@money-daemon/db/types";
import * as v from "valibot";
import type { Source } from "./source.ts";

const accounts = [
  { externalId: "fixture-bank", name: "普通預金", institution: "サンプル銀行", type: "bank" },
  { externalId: "fixture-card", name: "メインカード", institution: "サンプルカード", type: "card" },
  { externalId: "fixture-securities", name: "NISA口座", institution: "サンプル証券", type: "securities" },
] as const;

const months = [
  { month: "2026-09", lastDay: "30" },
  { month: "2026-10", lastDay: "31" },
  { month: "2026-11", lastDay: "30" },
];

const monthlyTransactions = [
  { key: "salary", day: "25", account: "fixture-bank", amount: 320_000, major: "収入", minor: "給与", description: "給与 サンプル株式会社" },
  { key: "rent", day: "27", account: "fixture-bank", amount: -95_000, major: "住宅", minor: "家賃", description: "家賃" },
  { key: "electricity", day: "15", account: "fixture-bank", amount: -7_800, major: "水道・光熱費", minor: "電気代", description: "電気料金" },
  { key: "supermarket-1", day: "03", account: "fixture-card", amount: -6_420, major: "食費", minor: "食料品", description: "サンプルマート" },
  { key: "supermarket-2", day: "17", account: "fixture-card", amount: -5_980, major: "食費", minor: "食料品", description: "サンプルマート" },
  { key: "cafe", day: "09", account: "fixture-card", amount: -1_650, major: "食費", minor: "カフェ", description: "サンプルカフェ" },
  { key: "dinner", day: "21", account: "fixture-card", amount: -12_800, major: "食費", minor: "外食", description: "居酒屋" },
  { key: "nisa", day: "26", account: "fixture-bank", amount: -50_000, major: "振替", minor: null, description: "サンプル証券へ振替", transfer: true },
];

const monthEndAssets = [
  { account: "fixture-bank", category: "預金・現金", base: 1_180_000, step: 120_000 },
  { account: "fixture-securities", category: "投資信託", base: 820_000, step: 65_000 },
  { account: "fixture-securities", category: "株式(現物)", base: 210_000, step: 8_000 },
];

export const fixtureSource: Source = {
  name: "fixture",
  async fetch() {
    return v.parse(scrapeResultSchema, {
      fetchedAt: new Date().toISOString(),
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
        })),
      ),
      snapshots: months.flatMap(({ month, lastDay }, index) =>
        monthEndAssets.map((row) => ({
          accountExternalId: row.account,
          date: `${month}-${lastDay}`,
          category: row.category,
          amount: row.base + index * row.step,
        })),
      ),
      holdings: [],
      holdingSnapshots: [],
      cardWithdrawals: [],
    });
  },
};
