import * as v from "valibot";
import { scrapeResultSchema, type ScrapeResult } from "../src/types.ts";

type TransactionInput = {
  externalId: string;
  date: string;
  amount: number;
  categoryMajor: string;
  categoryMinor?: string | null;
  description?: string;
  accountExternalId?: string;
  isTransfer?: boolean;
  counterpartAccountExternalId?: string | null;
};

type SnapshotInput = {
  accountExternalId: string;
  date: string;
  category: string;
  amount: number;
};

type HoldingInput = {
  externalId: string;
  accountExternalId?: string;
  name?: string;
  kind?: string;
};

type HoldingSnapshotInput = {
  holdingExternalId: string;
  date: string;
  value: number;
  cost: number;
  dailyChange?: number | null;
};

type CardWithdrawalInput = {
  cardAccountExternalId?: string;
  statementMonth: string;
  date: string;
  amount: number;
  confirmed?: boolean;
};

type AssetHistoryInput = { date: string; category: string; amount: number };

type LiabilitiesInput = {
  date: string;
  items: { category: string; name: string; institution: string; amount: number }[];
} | null;

export const ACCOUNTS = [
  { externalId: "bank", name: "Main", institution: "Test Bank", type: "bank" },
  { externalId: "savings", name: "Savings", institution: "Other Bank", type: "bank" },
  { externalId: "card", name: "Card", institution: "Test Card", type: "card" },
  { externalId: "securities", name: "NISA", institution: "Test Securities", type: "securities" },
  { externalId: "ideco", name: "iDeCo", institution: "Other Securities", type: "securities" },
] as const;

export function scrapeResult({
  fetchedAt = "2026-12-01T00:00:00Z",
  accounts = ACCOUNTS,
  transactions = [],
  snapshots = [],
  holdings = [],
  holdingSnapshots = [],
  cardWithdrawals = [],
  assetHistory = [],
  liabilities = null,
}: {
  fetchedAt?: string;
  accounts?: readonly (typeof ACCOUNTS)[number][];
  transactions?: TransactionInput[];
  snapshots?: SnapshotInput[];
  holdings?: HoldingInput[];
  holdingSnapshots?: HoldingSnapshotInput[];
  cardWithdrawals?: CardWithdrawalInput[];
  assetHistory?: AssetHistoryInput[];
  liabilities?: LiabilitiesInput;
}): ScrapeResult {
  return v.parse(scrapeResultSchema, {
    fetchedAt,
    accounts,
    transactions: transactions.map((transaction) => ({
      accountExternalId: "bank",
      categoryMinor: null,
      description: transaction.externalId,
      isTransfer: false,
      counterpartAccountExternalId: null,
      ...transaction,
    })),
    snapshots,
    holdings: holdings.map((holding) => ({
      accountExternalId: "securities",
      name: holding.externalId,
      kind: "投資信託",
      ...holding,
    })),
    holdingSnapshots: holdingSnapshots.map((snapshot) => ({ dailyChange: null, ...snapshot })),
    cardWithdrawals: cardWithdrawals.map((withdrawal) => ({
      cardAccountExternalId: "card",
      confirmed: true,
      ...withdrawal,
    })),
    assetHistory,
    liabilities,
  });
}
