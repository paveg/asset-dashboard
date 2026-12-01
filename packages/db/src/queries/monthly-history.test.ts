import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import { saveScrapeResult } from "../repositories/save-scrape-result.ts";
import { getInvestmentHistory, getNetWorthHistory } from "./monthly-history.ts";

const db = createDb(env.DB);

it("totals the last holding snapshot of each of the latest months", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      holdings: [{ externalId: "fund" }, { externalId: "stock", kind: "株式" }],
      holdingSnapshots: [
        { holdingExternalId: "fund", date: "2026-09-30", value: 90_000, cost: 80_000 },
        { holdingExternalId: "fund", date: "2026-10-15", value: 1, cost: 1 },
        { holdingExternalId: "fund", date: "2026-10-31", value: 100_000, cost: 90_000 },
        { holdingExternalId: "stock", date: "2026-10-31", value: 50_000, cost: 40_000 },
        { holdingExternalId: "fund", date: "2026-12-01", value: 120_000, cost: 100_000 },
      ],
    }),
  );

  expect(await getInvestmentHistory(db, 2)).toEqual([
    { month: "2026-10", date: "2026-10-31", value: 150_000, cost: 130_000 },
    { month: "2026-12", date: "2026-12-01", value: 120_000, cost: 100_000 },
  ]);
});

it("totals the last asset snapshot of each of the latest months", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-10-31", category: "預金・現金", amount: 500_000 },
        { accountExternalId: "securities", date: "2026-10-31", category: "投資信託", amount: 300_000 },
        { accountExternalId: "bank", date: "2026-11-15", category: "預金・現金", amount: 1 },
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 450_000 },
        { accountExternalId: "savings", date: "2026-11-30", category: "預金・現金", amount: 600_000 },
      ],
    }),
  );

  expect(await getNetWorthHistory(db, 12)).toEqual([
    { month: "2026-10", date: "2026-10-31", total: 800_000 },
    { month: "2026-11", date: "2026-11-30", total: 1_050_000 },
  ]);
});
