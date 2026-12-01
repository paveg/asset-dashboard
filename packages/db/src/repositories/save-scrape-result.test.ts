import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import { accounts, assetSnapshots, transactions } from "../schema.ts";
import { saveScrapeResult } from "./save-scrape-result.ts";

const db = createDb(env.DB);

async function readAllRows() {
  return {
    accounts: await db.select().from(accounts),
    transactions: await db.select().from(transactions),
    snapshots: await db.select().from(assetSnapshots),
  };
}

const result = scrapeResult({
  transactions: Array.from({ length: 30 }, (_, index) => ({
    externalId: `tx-${index}`,
    date: `2026-11-${String((index % 28) + 1).padStart(2, "0")}`,
    amount: -(index + 1) * 100,
    categoryMajor: "食費",
  })),
  snapshots: [
    { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 500_000 },
  ],
});

it("leaves the same rows when the same result is saved twice", async () => {
  await saveScrapeResult(db, result);
  const afterFirstSave = await readAllRows();
  await saveScrapeResult(db, result);

  expect(await readAllRows()).toEqual(afterFirstSave);
  expect(afterFirstSave.accounts).toHaveLength(3);
  expect(afterFirstSave.transactions).toHaveLength(30);
  expect(afterFirstSave.snapshots).toHaveLength(1);
});

it("updates a re-saved transaction in place", async () => {
  await saveScrapeResult(db, result);
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "tx-0", date: "2026-11-01", amount: -999, categoryMajor: "日用品" },
      ],
    }),
  );

  const rows = await db.select().from(transactions);
  expect(rows).toHaveLength(30);
  expect(rows.find((row) => row.externalId === "tx-0")).toMatchObject({
    amount: -999,
    categoryMajor: "日用品",
  });
});

it("saves nothing when one statement in the batch fails", async () => {
  const orphaned = {
    ...result,
    transactions: result.transactions.map((row) => ({ ...row, accountExternalId: "missing" })),
  };

  await expect(saveScrapeResult(db, orphaned)).rejects.toThrow();
  expect(await readAllRows()).toEqual({ accounts: [], transactions: [], snapshots: [] });
});
