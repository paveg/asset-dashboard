import { yearMonthSchema, yenSchema, type MonthlySummary } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { breakdown } from "./category-breakdown.ts";

type Category = [major: string, minor: string | null, amount: number];

const yen = (amount: number) => v.parse(yenSchema, amount);

// A month whose categories are `categories`, as getMonthlySummary returns
// them: they add up to net.
function summaryOf(categories: Category[]): MonthlySummary {
  const income = categories.reduce((sum, [, , amount]) => sum + Math.max(amount, 0), 0);
  const expense = categories.reduce((sum, [, , amount]) => sum + Math.max(-amount, 0), 0);
  return {
    month: v.parse(yearMonthSchema, "2026-11"),
    income: yen(income),
    expense: yen(expense),
    net: yen(income - expense),
    byCategory: categories
      .map(([categoryMajor, categoryMinor, amount]) => ({
        categoryMajor,
        categoryMinor,
        amount: yen(amount),
      }))
      .toSorted((a, b) => a.amount - b.amount),
  };
}

const total = (rows: { amount: number }[]) => rows.reduce((sum, row) => sum + row.amount, 0);
const shown = (rows: { name: string; amount: number }[]) =>
  rows.map(({ name, amount }) => ({ name, amount }));

// The key of the income row of 500 in a month of `categories`.
const keyOf500 = (categories: Category[]) =>
  breakdown(summaryOf(categories), "income").find((row) => row.amount === 500)?.key;

describe("breakdown", () => {
  it("lists an income minor that netted below zero as spending", () => {
    const summary = summaryOf([
      ["収入", "給与", 500_000],
      ["収入", "事業・副業", -200_000],
      ["住宅", null, -90_000],
    ]);

    const income = breakdown(summary, "income");
    const expense = breakdown(summary, "expense");
    expect(shown(income)).toEqual([{ name: "給与", amount: 500_000 }]);
    expect(shown(expense)).toEqual([
      { name: "事業・副業", amount: 200_000 },
      { name: "住宅", amount: 90_000 },
    ]);
    expect(total(income) - total(expense)).toBe(summary.net);
  });

  it("names the major of an income minor that reads like another category", () => {
    const rows = breakdown(
      summaryOf([
        ["収入", "その他", 500],
        ["その他", null, 300],
        ["収入", null, 100],
      ]),
      "income",
    );
    expect(shown(rows)).toEqual([
      { name: "その他（収入）", amount: 500 },
      { name: "その他", amount: 300 },
      { name: "収入", amount: 100 },
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(3);
  });

  it("keys a category the same way in every month, for the change from last month", () => {
    expect(keyOf500([["収入", "その他", 500]])).toBe(
      keyOf500([
        ["収入", "その他", 500],
        ["その他", null, 300],
      ]),
    );
    expect(keyOf500([["収入", "その他", 500]])).not.toBe(keyOf500([["その他", null, 500]]));
  });

  it("adds up to the month's net on random months, every row told apart", () => {
    const majors = ["収入", "食費", "その他", "住宅"];
    const minors = [null, "給与", "その他", "事業・副業"];
    let state = 7;
    const next = (below: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
      return state % below;
    };
    for (let round = 0; round < 200; round += 1) {
      const categories = new Map<string, Category>();
      for (let i = next(10); i >= 0; i -= 1) {
        const major = majors[next(majors.length)] ?? "食費";
        const minor = major === "収入" ? (minors[next(minors.length)] ?? null) : null;
        categories.set(`${major}/${minor}`, [major, minor, next(200_001) - 100_000]);
      }
      const summary = summaryOf([...categories.values()]);

      const income = breakdown(summary, "income");
      const expense = breakdown(summary, "expense");
      expect(total(income) - total(expense)).toBe(summary.net);
      for (const rows of [income, expense]) {
        expect(rows.every((row) => row.amount > 0)).toBe(true);
        expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
        expect(new Set(rows.map((row) => row.name)).size).toBe(rows.length);
      }
    }
  });
});
