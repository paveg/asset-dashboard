import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import * as v from "valibot";
import { resetDatabase } from "../../test/reset-database.ts";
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
      { categoryMajor: "住宅", categoryMinor: null, amount: -90_000 },
      { categoryMajor: "食費", categoryMinor: null, amount: -8_000 },
      { categoryMajor: "収入", categoryMinor: null, amount: 300_000 },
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
    byCategory: [{ categoryMajor: "収入", categoryMinor: null, amount: 300_000 }],
  });
});

it("splits income by minor category and nets every other major", async () => {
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
  expect(summary.byCategory).toEqual([
    { categoryMajor: "食費", categoryMinor: null, amount: -2_000 },
    { categoryMajor: "収入", categoryMinor: "配当所得", amount: 4_000 },
    { categoryMajor: "日用品", categoryMinor: null, amount: 8_000 },
    { categoryMajor: "収入", categoryMinor: "賞与", amount: 50_000 },
    { categoryMajor: "収入", categoryMinor: "給与", amount: 300_000 },
  ]);
});

it("keeps an income minor that netted below zero, so the categories add up to net", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        {
          externalId: "salary",
          date: "2026-11-25",
          amount: 500_000,
          categoryMajor: "収入",
          categoryMinor: "給与",
        },
        {
          externalId: "side-refund",
          date: "2026-11-26",
          amount: -200_000,
          categoryMajor: "収入",
          categoryMinor: "事業・副業",
        },
        { externalId: "rent", date: "2026-11-27", amount: -90_000, categoryMajor: "住宅" },
      ],
    }),
  );

  const summary = await getMonthlySummary(db, november);
  expect(summary.net).toBe(210_000);
  expect(summary.byCategory).toEqual([
    { categoryMajor: "収入", categoryMinor: "事業・副業", amount: -200_000 },
    { categoryMajor: "住宅", categoryMinor: null, amount: -90_000 },
    { categoryMajor: "収入", categoryMinor: "給与", amount: 500_000 },
  ]);
});

it("tells apart an income minor and a major that share a name", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        {
          externalId: "misc-income",
          date: "2026-11-25",
          amount: 500,
          categoryMajor: "収入",
          categoryMinor: "その他",
        },
        { externalId: "misc-refund", date: "2026-11-26", amount: 300, categoryMajor: "その他" },
      ],
    }),
  );

  expect((await getMonthlySummary(db, november)).byCategory).toEqual([
    { categoryMajor: "その他", categoryMinor: null, amount: 300 },
    { categoryMajor: "収入", categoryMinor: "その他", amount: 500 },
  ]);
});

// A small linear congruential generator, so a failure reruns the same way.
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state % below;
  };
}

it("adds the categories up to net, and income less expense, on random months", async () => {
  const majors = ["収入", "食費", "その他", "住宅"];
  const minors = [null, "給与", "その他", "事業・副業"];
  for (let seed = 1; seed <= 20; seed += 1) {
    const next = random(seed);
    await saveScrapeResult(
      db,
      scrapeResult({
        transactions: Array.from({ length: 1 + next(12) }, (_, index) => ({
          externalId: `${seed}-${index}`,
          date: `2026-11-${String(1 + next(30)).padStart(2, "0")}`,
          amount: next(200_001) - 100_000,
          categoryMajor: majors[next(majors.length)] ?? "食費",
          categoryMinor: minors[next(minors.length)] ?? null,
          isTransfer: next(8) === 0,
          counterpartAccountExternalId: null,
        })),
      }),
    );

    const summary = await getMonthlySummary(db, november);
    const amounts = summary.byCategory.map((row) => row.amount);
    expect(amounts.reduce((total, amount) => total + amount, 0)).toBe(summary.net);
    expect(summary.net).toBe(summary.income - summary.expense);
    expect(amounts).toEqual(amounts.toSorted((a, b) => a - b));
    const keys = summary.byCategory.map((row) => `${row.categoryMajor}/${row.categoryMinor}`);
    expect(new Set(keys).size).toBe(keys.length);
    const split = summary.byCategory.filter((row) => row.categoryMinor !== null);
    expect(split.every((row) => row.categoryMajor === "収入")).toBe(true);
    await resetDatabase(env.DB);
  }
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

it("lists every month of a year below 100 with its own transactions", async () => {
  await saveScrapeResult(
    db,
    scrapeResult({
      transactions: [
        { externalId: "old", date: "0050-02-10", amount: -1_000, categoryMajor: "食費" },
        { externalId: "new", date: "1950-02-10", amount: -9_000, categoryMajor: "食費" },
      ],
    }),
  );

  expect(
    await getCashflow(db, v.parse(yearMonthSchema, "0050-01"), v.parse(yearMonthSchema, "0050-03")),
  ).toEqual([
    { month: "0050-01", income: 0, expense: 0, net: 0 },
    { month: "0050-02", income: 0, expense: 1_000, net: -1_000 },
    { month: "0050-03", income: 0, expense: 0, net: 0 },
  ]);
});
