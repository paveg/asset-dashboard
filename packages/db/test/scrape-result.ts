import * as v from "valibot";
import { scrapeResultSchema, type ScrapeResult } from "../src/types.ts";

type TransactionInput = {
  externalId: string;
  date: string;
  amount: number;
  categoryMajor: string;
  accountExternalId?: string;
  isTransfer?: boolean;
};

type SnapshotInput = {
  accountExternalId: string;
  date: string;
  category: string;
  amount: number;
};

export function scrapeResult({
  transactions = [],
  snapshots = [],
}: {
  transactions?: TransactionInput[];
  snapshots?: SnapshotInput[];
}): ScrapeResult {
  return v.parse(scrapeResultSchema, {
    fetchedAt: "2026-12-01T00:00:00Z",
    accounts: [
      { externalId: "bank", name: "Main", institution: "Test Bank", type: "bank" },
      { externalId: "card", name: "Card", institution: "Test Card", type: "card" },
      { externalId: "securities", name: "NISA", institution: "Test Securities", type: "securities" },
    ],
    transactions: transactions.map((transaction) => ({
      accountExternalId: "bank",
      categoryMinor: null,
      description: transaction.externalId,
      isTransfer: false,
      ...transaction,
    })),
    snapshots,
  });
}
