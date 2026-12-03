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
    {
      month: "2026-10",
      date: "2026-10-31",
      oldestDate: "2026-10-31",
      value: 150_000,
      cost: 130_000,
    },
    {
      month: "2026-12",
      date: "2026-12-01",
      oldestDate: "2026-12-01",
      value: 120_000,
      cost: 100_000,
    },
  ]);
});

it("lists the asset history's categories on the last date of each month", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      assetHistory: [
        { date: "2013-11-30", category: "預金・現金", amount: 100_000 },
        { date: "2013-11-30", category: "投資信託", amount: 0 },
        { date: "2026-10-31", category: "預金・現金", amount: 500_000 },
        { date: "2026-10-31", category: "投資信託", amount: 300_000 },
        { date: "2026-11-15", category: "預金・現金", amount: 1 },
        { date: "2026-11-30", category: "預金・現金", amount: 350_000 },
        { date: "2026-11-30", category: "投資信託", amount: 450_000 },
        { date: "2026-11-30", category: "FX", amount: -20_000 },
        { date: "2026-12-02", category: "預金・現金", amount: 460_000 },
        { date: "2026-12-03", category: "預金・現金", amount: 470_000 },
        { date: "2026-12-03", category: "暗号資産", amount: 5_000 },
      ],
    }),
  );

  const november = {
    month: "2026-11",
    date: "2026-11-30",
    total: 780_000,
    byCategory: [
      { category: "投資信託", amount: 450_000 },
      { category: "預金・現金", amount: 350_000 },
      { category: "FX", amount: -20_000 },
    ],
  };
  const december = {
    month: "2026-12",
    date: "2026-12-03",
    total: 475_000,
    byCategory: [
      { category: "預金・現金", amount: 470_000 },
      { category: "暗号資産", amount: 5_000 },
    ],
  };
  expect(await getNetWorthHistory(db)).toEqual([
    {
      month: "2013-11",
      date: "2013-11-30",
      total: 100_000,
      byCategory: [
        { category: "預金・現金", amount: 100_000 },
        { category: "投資信託", amount: 0 },
      ],
    },
    {
      month: "2026-10",
      date: "2026-10-31",
      total: 800_000,
      byCategory: [
        { category: "預金・現金", amount: 500_000 },
        { category: "投資信託", amount: 300_000 },
      ],
    },
    november,
    december,
  ]);
  expect(await getNetWorthHistory(db, 2)).toEqual([november, december]);
});

it("ignores asset snapshots in the net worth history", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 1 },
      ],
    }),
  );

  expect(await getNetWorthHistory(db)).toEqual([]);
});

it("keeps an account whose last snapshot of the month is a day older than another's", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        {
          accountExternalId: "securities",
          date: "2026-11-30",
          category: "投資信託",
          amount: 1_000_000,
        },
        { accountExternalId: "ideco", date: "2026-11-29", category: "株式(現物)", amount: 500_000 },
        { accountExternalId: "bank", date: "2026-11-30", category: "預金・現金", amount: 300_000 },
      ],
      holdings: [
        { externalId: "fund" },
        { externalId: "stock", accountExternalId: "ideco", kind: "株式" },
      ],
      holdingSnapshots: [
        { holdingExternalId: "fund", date: "2026-11-30", value: 1_000_000, cost: 900_000 },
        { holdingExternalId: "stock", date: "2026-11-29", value: 500_000, cost: 400_000 },
      ],
    }),
  );

  expect(await getInvestmentHistory(db, 12)).toEqual([
    {
      month: "2026-11",
      date: "2026-11-30",
      oldestDate: "2026-11-29",
      value: 1_500_000,
      cost: 1_300_000,
    },
  ]);
});
