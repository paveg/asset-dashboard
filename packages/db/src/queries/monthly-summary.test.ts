import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import * as v from "valibot";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import { saveScrapeResult } from "../repositories/save-scrape-result.ts";
import { yearMonthSchema } from "../types.ts";
import { getMonthlySummary } from "./monthly-summary.ts";

const db = createDb(env.DB);
const november = v.parse(yearMonthSchema, "2026-11");

it("sums income, expense, and net by category for one month", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "salary", date: "2026-11-25", amount: 300_000, categoryMajor: "収入" },
        { externalId: "rent", date: "2026-11-27", amount: -90_000, categoryMajor: "住宅" },
        { externalId: "lunch", date: "2026-11-01", amount: -3_000, categoryMajor: "食費" },
        { externalId: "dinner", date: "2026-11-30", amount: -5_000, categoryMajor: "食費" },
        { externalId: "october", date: "2026-10-31", amount: -1_000, categoryMajor: "食費" },
        { externalId: "december", date: "2026-12-01", amount: -1_000, categoryMajor: "食費" },
      ],
    }),
  );

  expect(await getMonthlySummary(db, november)).toEqual({
    month: "2026-11",
    income: 300_000,
    expense: 98_000,
    net: 202_000,
    byCategory: [
      { categoryMajor: "住宅", amount: -90_000 },
      { categoryMajor: "食費", amount: -8_000 },
      { categoryMajor: "収入", amount: 300_000 },
    ],
  });
});

it("excludes transfers between accounts", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "salary", date: "2026-11-25", amount: 300_000, categoryMajor: "収入" },
        {
          externalId: "to-securities",
          date: "2026-11-26",
          amount: -50_000,
          categoryMajor: "振替",
          isTransfer: true,
          counterpartAccountExternalId: null,
        },
        {
          externalId: "from-bank",
          date: "2026-11-26",
          amount: 50_000,
          categoryMajor: "振替",
          accountExternalId: "securities",
          isTransfer: true,
          counterpartAccountExternalId: null,
        },
      ],
    }),
  );

  expect(await getMonthlySummary(db, november)).toEqual({
    month: "2026-11",
    income: 300_000,
    expense: 0,
    net: 300_000,
    byCategory: [{ categoryMajor: "収入", amount: 300_000 }],
  });
});
