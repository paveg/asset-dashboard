import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import { saveScrapeResult } from "../repositories/save-scrape-result.ts";
import { getLatestAssets } from "./latest-assets.ts";

const db = createDb(env.DB);

it("totals each category across accounts on the latest snapshot date", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      snapshots: [
        {
          accountExternalId: "bank",
          date: "2026-10-31",
          category: "預金・現金",
          amount: 1_000_000,
        },
        {
          accountExternalId: "bank",
          date: "2026-11-30",
          category: "預金・現金",
          amount: 1_200_000,
        },
        {
          accountExternalId: "securities",
          date: "2026-10-31",
          category: "投資信託",
          amount: 700_000,
        },
        {
          accountExternalId: "securities",
          date: "2026-11-30",
          category: "投資信託",
          amount: 800_000,
        },
        {
          accountExternalId: "securities",
          date: "2026-11-30",
          category: "預金・現金",
          amount: 50_000,
        },
      ],
    }),
  );

  expect(await getLatestAssets(db)).toEqual({
    date: "2026-11-30",
    oldestDate: "2026-11-30",
    total: 2_050_000,
    byCategory: [
      { category: "預金・現金", amount: 1_250_000 },
      { category: "投資信託", amount: 800_000 },
    ],
  });
});

it("takes each account's latest snapshot when another account has a later date", async () => {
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
    }),
  );

  expect(await getLatestAssets(db)).toEqual({
    date: "2026-11-30",
    oldestDate: "2026-11-29",
    total: 1_800_000,
    byCategory: [
      { category: "投資信託", amount: 1_000_000 },
      { category: "株式(現物)", amount: 500_000 },
      { category: "預金・現金", amount: 300_000 },
    ],
  });
});

it("returns null before any snapshot is saved", async () => {
  expect(await getLatestAssets(db)).toBeNull();
});
