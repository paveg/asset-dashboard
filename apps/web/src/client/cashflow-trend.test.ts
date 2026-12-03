import { yearMonthSchema, yenSchema, type CashflowMonth } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  adjacentMonth,
  barPath,
  columnAt,
  layoutTrend,
  trendSpan,
  yearToDate,
} from "./cashflow-trend.ts";
import { shiftMonth } from "./dates.ts";

const ym = (month: string) => v.parse(yearMonthSchema, month);

function cashflow(at: string, income: number, expense: number): CashflowMonth {
  return {
    month: ym(at),
    income: v.parse(yenSchema, income),
    expense: v.parse(yenSchema, expense),
    net: v.parse(yenSchema, income - expense),
  };
}

// `count` months from `from`, each earning 300,000 and spending `expense`.
function months(from: string, count: number, expense = 200_000): CashflowMonth[] {
  return Array.from({ length: count }, (_, index) =>
    cashflow(shiftMonth(ym(from), index), 300_000, expense),
  );
}

describe("trendSpan", () => {
  it("ends at the current month while the selected month is in the window", () => {
    expect(trendSpan(ym("2026-11"), ym("2026-12"), 12)).toEqual({
      from: ym("2026-01"),
      first: ym("2026-01"),
      to: ym("2026-12"),
    });
  });

  it("asks back to January of the selected year when the window starts later", () => {
    expect(trendSpan(ym("2025-09"), ym("2026-06"), 12)).toEqual({
      from: ym("2025-01"),
      first: ym("2025-07"),
      to: ym("2026-06"),
    });
  });

  it("ends at the selected month when it is older than the window", () => {
    expect(trendSpan(ym("2024-05"), ym("2026-12"), 12)).toEqual({
      from: ym("2023-06"),
      first: ym("2023-06"),
      to: ym("2024-05"),
    });
  });

  it("reaches three years back for a 36 month window", () => {
    expect(trendSpan(ym("2024-05"), ym("2026-12"), 36)).toEqual({
      from: ym("2024-01"),
      first: ym("2024-01"),
      to: ym("2026-12"),
    });
  });
});

describe("adjacentMonth", () => {
  it("steps past the window's first month, and the window follows", () => {
    const current = ym("2026-12");
    const { first } = trendSpan(ym("2026-01"), current, 12);
    expect(first).toBe("2026-01");
    const before = adjacentMonth(first, -1, current);
    expect(before).toBe("2025-12");
    const span = trendSpan(before, current, 12);
    expect(span.first <= before && before <= span.to).toBe(true);
  });

  it("steps forward from a window that ends at the selected month", () => {
    const current = ym("2026-12");
    const selected = ym("2024-05");
    expect(trendSpan(selected, current, 12).to).toBe(selected);
    const after = adjacentMonth(selected, 1, current);
    expect(after).toBe("2024-06");
    const span = trendSpan(after, current, 12);
    expect(span.first <= after && after <= span.to).toBe(true);
  });

  it("stops at the current month", () => {
    expect(adjacentMonth(ym("2026-12"), 1, ym("2026-12"))).toBe("2026-12");
    expect(adjacentMonth(ym("2026-12"), -1, ym("2026-12"))).toBe("2026-11");
  });
});

describe("yearToDate", () => {
  it("sums January through the selected month", () => {
    const points = [
      cashflow("2025-12", 9, 9),
      cashflow("2026-01", 300, 100),
      cashflow("2026-02", 300, 500),
    ];
    expect(yearToDate([...points, cashflow("2026-03", 1, 1)], ym("2026-02"))).toEqual({
      first: ym("2026-01"),
      last: ym("2026-02"),
      income: 600,
      expense: 600,
      net: 0,
    });
  });

  it("is null when the points miss a month of it", () => {
    expect(yearToDate([cashflow("2026-02", 1, 1), cashflow("2026-03", 1, 1)], ym("2026-03"))).toBe(
      null,
    );
    expect(yearToDate([cashflow("2026-01", 1, 1)], ym("2026-02"))).toBe(null);
  });
});

describe("layoutTrend", () => {
  it("puts income above the zero line and expense below it on one scale", () => {
    const layout = layoutTrend([cashflow("2026-01", 300_000, 100_000)], 400, 240);
    const [column] = layout.columns;
    if (!column) throw new Error("no column");
    expect(column.income.y + column.income.height).toBeCloseTo(layout.zeroY);
    expect(column.expense.y).toBeCloseTo(layout.zeroY);
    expect(column.income.height).toBeCloseTo(column.expense.height * 3);
    expect(column.netY).toBeCloseTo(layout.zeroY - column.income.height * (2 / 3));
  });

  it("draws a net below zero under the zero line", () => {
    const layout = layoutTrend([cashflow("2026-01", 100_000, 300_000)], 400, 240);
    expect(layout.columns[0]?.netY).toBeGreaterThan(layout.zeroY);
  });

  it("keeps every mark inside the plot", () => {
    const layout = layoutTrend(months("2025-01", 36, 450_000), 320, 200);
    for (const column of layout.columns) {
      expect(column.income.y).toBeGreaterThanOrEqual(layout.top);
      expect(column.expense.y + column.expense.height).toBeLessThanOrEqual(layout.bottom + 0.001);
      expect(column.x).toBeGreaterThanOrEqual(layout.left);
      expect(column.x + layout.columnWidth).toBeLessThanOrEqual(layout.right + 0.001);
    }
  });

  it("caps bars at 24px and drops the net dots when columns are narrow", () => {
    const wide = layoutTrend(months("2026-01", 12), 1200, 240);
    expect(wide.barWidth).toBe(24);
    expect(wide.showDots).toBe(true);
    const narrow = layoutTrend(months("2024-01", 36), 320, 200);
    expect(narrow.barWidth).toBeLessThan(narrow.columnWidth);
    expect(narrow.showDots).toBe(false);
  });

  it("labels every month when there is room and thins them out when not", () => {
    const wide = layoutTrend(months("2025-12", 12), 1200, 240);
    expect(wide.xLabels.map((label) => label.label)).toEqual([
      "12月",
      "2026/1",
      "2月",
      "3月",
      "4月",
      "5月",
      "6月",
      "7月",
      "8月",
      "9月",
      "10月",
      "11月",
    ]);
    const narrow = layoutTrend(months("2024-01", 36), 320, 200);
    expect(narrow.xLabels.map((label) => label.label)).toEqual(["2024/1", "2025/1", "2026/1"]);
  });

  it("names the month of each label, which differ where the texts repeat", () => {
    const layout = layoutTrend(months("2024-01", 36), 700, 220);
    const texts = layout.xLabels.map((label) => label.label);
    expect(new Set(texts).size).toBeLessThan(texts.length);
    const labelled = layout.xLabels.map((label) => label.month);
    expect(new Set(labelled).size).toBe(labelled.length);
    for (const label of layout.xLabels) {
      const column = layout.columns.find((candidate) => candidate.month === label.month);
      expect(column).toBeDefined();
    }
  });

  it("keeps labels apart and inside the chart", () => {
    for (const width of [320, 390, 700, 1200]) {
      for (const count of [12, 36]) {
        const layout = layoutTrend(months("2024-01", count), width, 220);
        const xs = layout.xLabels.map((label) => label.x);
        xs.slice(1).forEach((x, index) => expect(x - (xs[index] ?? 0)).toBeGreaterThan(30));
        for (const x of xs) {
          expect(x).toBeGreaterThan(0);
          expect(x).toBeLessThan(width);
        }
      }
    }
  });

  it("finds the column under a pointer, clamped to the ends", () => {
    const layout = layoutTrend(months("2026-01", 12), 600, 240);
    const third = layout.columns[2];
    if (!third) throw new Error("no column");
    expect(columnAt(layout, third.center)).toBe(2);
    expect(columnAt(layout, 0)).toBe(0);
    expect(columnAt(layout, 10_000)).toBe(11);
  });
});

describe("barPath", () => {
  it("is square on the zero line and rounded at the far end", () => {
    expect(barPath(10, 8, { y: 20, height: 30 }, true)).toBe(
      "M6,50V24Q6,20 10,20H10Q14,20 14,24V50Z",
    );
    expect(barPath(10, 8, { y: 50, height: 30 }, false)).toBe(
      "M6,50V76Q6,80 10,80H10Q14,80 14,76V50Z",
    );
  });

  it("rounds no more than a short bar is tall", () => {
    expect(barPath(10, 8, { y: 48, height: 2 }, true)).toBe(
      "M6,50V50Q6,48 8,48H12Q14,48 14,50V50Z",
    );
  });
});
