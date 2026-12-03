import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import { saveScrapeResult } from "../repositories/save-scrape-result.ts";
import { getBalanceSheet } from "./balance-sheet.ts";

const db = createDb(env.DB);

const card = (name: string, institution: string, amount: number) => ({
  category: "クレジットカード利用残高",
  name,
  institution,
  amount,
});
const loan = { category: "その他", name: "ローン", institution: "Bank", amount: 2_000_000 };
const cash = (date: string) => ({ date, category: "預金・現金", amount: 3_000_000 });

it("nets each side's latest date and groups liabilities by category", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({ liabilities: { date: "2026-12-01", items: [card("ご利用残高", "Old", 999)] } }),
  );
  await saveScrapeResult(
    db,
    scrapeResult({
      assetHistory: [
        { date: "2026-11-30", category: "預金・現金", amount: 1 },
        { date: "2026-12-02", category: "預金・現金", amount: 1_200_000 },
        { date: "2026-12-02", category: "投資信託", amount: 3_000_000 },
        { date: "2026-12-02", category: "暗号資産", amount: 0 },
      ],
      liabilities: {
        date: "2026-12-03",
        items: [
          card("ご利用残高", "Card A", 0),
          card("現在のご利用額", "Card B", 45_000),
          card("ご利用残高", "Card C", 3_000),
          card("ご利用残高", "Card C", 3_000),
          loan,
        ],
      },
    }),
  );

  expect(await getBalanceSheet(db)).toEqual({
    assets: {
      date: "2026-12-02",
      total: 4_200_000,
      byCategory: [
        { category: "投資信託", amount: 3_000_000 },
        { category: "預金・現金", amount: 1_200_000 },
        { category: "暗号資産", amount: 0 },
      ],
    },
    liabilities: {
      date: "2026-12-03",
      total: 2_051_000,
      byCategory: [
        {
          category: "その他",
          total: 2_000_000,
          items: [{ name: "ローン", institution: "Bank", amount: 2_000_000 }],
        },
        {
          category: "クレジットカード利用残高",
          total: 51_000,
          items: [
            { name: "現在のご利用額", institution: "Card B", amount: 45_000 },
            { name: "ご利用残高", institution: "Card C", amount: 3_000 },
            { name: "ご利用残高", institution: "Card C", amount: 3_000 },
            { name: "ご利用残高", institution: "Card A", amount: 0 },
          ],
        },
      ],
    },
    netWorth: 2_149_000,
  });
});

it("answers empty sides with no date and a total of 0", async () => {
  expect(await getBalanceSheet(db)).toEqual({
    assets: { date: null, total: 0, byCategory: [] },
    liabilities: { date: null, total: 0, byCategory: [] },
    netWorth: 0,
  });

  await saveScrapeResult(
    db,
    scrapeResult({ assetHistory: [{ date: "2026-12-02", category: "預金・現金", amount: 500 }] }),
  );
  expect(await getBalanceSheet(db)).toMatchObject({
    liabilities: { date: null, total: 0, byCategory: [] },
    netWorth: 500,
  });
});

it("shows no debt once the same day's list comes back empty", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      assetHistory: [cash("2026-12-03")],
      liabilities: { date: "2026-12-03", items: [loan] },
    }),
  );
  await saveScrapeResult(
    db,
    scrapeResult({
      assetHistory: [cash("2026-12-03")],
      liabilities: { date: "2026-12-03", items: [] },
    }),
  );

  expect(await getBalanceSheet(db)).toMatchObject({
    liabilities: { date: "2026-12-03", total: 0, byCategory: [] },
    netWorth: 3_000_000,
  });
});

it("shows no debt when a later day's list comes back empty", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      assetHistory: [cash("2026-12-03")],
      liabilities: { date: "2026-12-03", items: [loan] },
    }),
  );
  await saveScrapeResult(
    db,
    scrapeResult({
      fetchedAt: "2026-12-20T00:00:00Z",
      assetHistory: [cash("2026-12-20")],
      liabilities: { date: "2026-12-20", items: [] },
    }),
  );

  expect(await getBalanceSheet(db)).toMatchObject({
    liabilities: { date: "2026-12-20", total: 0, byCategory: [] },
    netWorth: 3_000_000,
  });
});
