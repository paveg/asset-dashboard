import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import * as v from "valibot";
import { scrapeResult } from "../../test/scrape-result.ts";
import { createDb } from "../index.ts";
import { saveScrapeResult } from "../repositories/save-scrape-result.ts";
import { yearMonthSchema } from "../types.ts";
import { getCashflow, getMonthlySummary } from "./monthly-summary.ts";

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
    incomeByCategory: [{ category: "収入", amount: 300_000 }],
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
    incomeByCategory: [{ category: "収入", amount: 300_000 }],
  });
});

it("splits income by minor category and lists other categories that netted above zero", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        {
          externalId: "salary",
          date: "2026-11-25",
          amount: 300_000,
          categoryMajor: "収入",
          categoryMinor: "給与",
        },
        {
          externalId: "dividend",
          date: "2026-11-10",
          amount: 5_000,
          categoryMajor: "収入",
          categoryMinor: "配当所得",
        },
        {
          externalId: "clawback",
          date: "2026-11-11",
          amount: -1_000,
          categoryMajor: "収入",
          categoryMinor: "配当所得",
        },
        {
          externalId: "bonus",
          date: "2026-11-30",
          amount: 50_000,
          categoryMajor: "収入",
          categoryMinor: "賞与",
        },
        { externalId: "lunch", date: "2026-11-01", amount: -3_000, categoryMajor: "食費" },
        { externalId: "refund", date: "2026-11-02", amount: 1_000, categoryMajor: "食費" },
        { externalId: "return", date: "2026-11-03", amount: 8_000, categoryMajor: "日用品" },
        {
          externalId: "october",
          date: "2026-10-25",
          amount: 300_000,
          categoryMajor: "収入",
          categoryMinor: "給与",
        },
      ],
    }),
  );

  const summary = await getMonthlySummary(db, november);
  expect(summary.income).toBe(364_000);
  expect(summary.incomeByCategory).toEqual([
    { category: "給与", amount: 300_000 },
    { category: "賞与", amount: 50_000 },
    { category: "日用品", amount: 8_000 },
    { category: "配当所得", amount: 4_000 },
  ]);
});

it("lists every month in a range with its income, expense, and net, transfers left out", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "before", date: "2026-08-31", amount: -9_000, categoryMajor: "食費" },
        { externalId: "salary-9", date: "2026-09-25", amount: 300_000, categoryMajor: "収入" },
        { externalId: "rent-9", date: "2026-09-01", amount: -90_000, categoryMajor: "住宅" },
        { externalId: "refund-9", date: "2026-09-02", amount: 2_000, categoryMajor: "食費" },
        { externalId: "trip-11", date: "2026-11-30", amount: -400_000, categoryMajor: "旅行" },
        {
          externalId: "to-securities",
          date: "2026-11-26",
          amount: -50_000,
          categoryMajor: "振替",
          isTransfer: true,
          counterpartAccountExternalId: null,
        },
        { externalId: "after", date: "2026-12-01", amount: -1_000, categoryMajor: "食費" },
      ],
    }),
  );

  expect(await getCashflow(db, v.parse(yearMonthSchema, "2026-09"), november)).toEqual([
    { month: "2026-09", income: 302_000, expense: 90_000, net: 212_000 },
    { month: "2026-10", income: 0, expense: 0, net: 0 },
    { month: "2026-11", income: 0, expense: 400_000, net: -400_000 },
  ]);
});

it("crosses a year end", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "december", date: "2025-12-31", amount: -1_000, categoryMajor: "食費" },
        { externalId: "january", date: "2026-01-01", amount: 2_000, categoryMajor: "収入" },
      ],
    }),
  );

  expect(
    await getCashflow(db, v.parse(yearMonthSchema, "2025-12"), v.parse(yearMonthSchema, "2026-01")),
  ).toEqual([
    { month: "2025-12", income: 0, expense: 1_000, net: -1_000 },
    { month: "2026-01", income: 2_000, expense: 0, net: 2_000 },
  ]);
});
