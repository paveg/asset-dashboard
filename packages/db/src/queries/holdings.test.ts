import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import { saveScrapeResult } from "../repositories/save-scrape-result.ts";
import { getHoldings } from "./holdings.ts";

const db = createDb(env.DB);
const securities = { externalId: "securities", name: "NISA", institution: "Test Securities" };

it("summarizes the holdings on the latest snapshot date", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      holdings: [
        { externalId: "fund", name: "全世界株式" },
        { externalId: "stock", name: "自動車", kind: "株式" },
        { externalId: "sold", name: "売却済み" },
      ],
      holdingSnapshots: [
        { holdingExternalId: "sold", date: "2026-10-31", value: 1_000_000, cost: 1_000_000 },
        { holdingExternalId: "fund", date: "2026-10-31", value: 1, cost: 1 },
        {
          holdingExternalId: "fund",
          date: "2026-11-30",
          value: 600_000,
          cost: 500_000,
          dailyChange: 3_000,
        },
        { holdingExternalId: "stock", date: "2026-11-30", value: 200_000, cost: 250_000 },
      ],
    }),
  );

  expect(await getHoldings(db)).toEqual({
    date: "2026-11-30",
    total: {
      value: 800_000,
      cost: 750_000,
      gain: 50_000,
      gainRate: 50_000 / 750_000,
      dailyChange: 3_000,
    },
    holdings: [
      {
        externalId: "fund",
        name: "全世界株式",
        kind: "投資信託",
        account: securities,
        date: "2026-11-30",
        value: 600_000,
        cost: 500_000,
        gain: 100_000,
        gainRate: 0.2,
        dailyChange: 3_000,
        weight: 0.75,
      },
      {
        externalId: "stock",
        name: "自動車",
        kind: "株式",
        account: securities,
        date: "2026-11-30",
        value: 200_000,
        cost: 250_000,
        gain: -50_000,
        gainRate: -0.2,
        dailyChange: null,
        weight: 0.25,
      },
    ],
  });
});

it("takes each account's latest holdings when another account has a later date", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      holdings: [
        { externalId: "fund", name: "全世界株式" },
        { externalId: "stock", accountExternalId: "ideco", name: "自動車", kind: "株式" },
      ],
      holdingSnapshots: [
        { holdingExternalId: "fund", date: "2026-11-30", value: 1_000_000, cost: 900_000 },
        { holdingExternalId: "stock", date: "2026-11-29", value: 500_000, cost: 400_000 },
      ],
    }),
  );

  const summary = await getHoldings(db);

  expect(summary).toMatchObject({
    date: "2026-11-30",
    total: { value: 1_500_000, cost: 1_300_000 },
  });
  expect(summary?.holdings.map(({ externalId, date }) => ({ externalId, date }))).toEqual([
    { externalId: "fund", date: "2026-11-30" },
    { externalId: "stock", date: "2026-11-29" },
  ]);
});

it("reports no total daily change when no holding has one", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      holdings: [{ externalId: "fund" }],
      holdingSnapshots: [{ holdingExternalId: "fund", date: "2026-11-30", value: 0, cost: 0 }],
    }),
  );

  expect((await getHoldings(db))?.total).toEqual({
    value: 0,
    cost: 0,
    gain: 0,
    gainRate: null,
    dailyChange: null,
  });
});

it("returns null before any holding snapshot is saved", async () => {
  expect(await getHoldings(db)).toBeNull();
});
