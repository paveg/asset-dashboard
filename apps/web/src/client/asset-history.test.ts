import {
  isoDateSchema,
  yearMonthSchema,
  yenSchema,
  type NetWorthHistoryPoint,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  amountTicks,
  defaultRange,
  formatAxisYen,
  historyIn,
  nearest,
  rangesFor,
  timeTicks,
  type History,
} from "./asset-history.ts";

const day = (date: string) => v.parse(isoDateSchema, date);

function point(date: string, rows: Record<string, number>): NetWorthHistoryPoint {
  const byCategory = Object.entries(rows).map(([category, amount]) => ({
    category,
    amount: v.parse(yenSchema, amount),
  }));
  return {
    month: v.parse(yearMonthSchema, date.slice(0, 7)),
    date: day(date),
    total: v.parse(
      yenSchema,
      byCategory.reduce((sum, row) => sum + row.amount, 0),
    ),
    byCategory,
  };
}

// One point at the end of each month from `from`, `count` months long.
function monthly(from: string, count: number, rows: Record<string, number> = { 預金: 1 }) {
  const [year, month] = from.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const end = new Date(Date.UTC(year ?? 0, (month ?? 1) + index, 0));
    return point(end.toISOString().slice(0, 10), rows);
  });
}

const read = ({ layers }: History) =>
  layers.map((layer) => ({
    label: layer.label,
    fill: layer.series.fill,
    values: layer.values,
    above: layer.above,
    below: layer.below,
  }));

describe("historyIn", () => {
  it("stacks categories largest first from the bottom, ranked on the latest point", () => {
    const history = historyIn(
      [
        point("2026-10-31", { 預金: 300, 投資信託: 100 }),
        point("2026-11-30", { 投資信託: 500, 預金: 200 }),
      ],
      "all",
    );

    expect(read(history)).toEqual([
      {
        label: "投資信託",
        fill: "fill-series-1",
        values: [100, 500],
        above: { low: [0, 0], high: [100, 500] },
        below: { low: [0, 0], high: [0, 0] },
      },
      {
        label: "預金",
        fill: "fill-series-2",
        values: [300, 200],
        above: { low: [100, 500], high: [400, 700] },
        below: { low: [0, 0], high: [0, 0] },
      },
    ]);
  });

  it("folds what the latest point ranks past the third into その他", () => {
    const history = historyIn(
      [
        point("2026-10-31", { 株式: 50 }),
        point("2026-11-30", { 預金: 400, 投資信託: 300, 暗号資産: 200, ポイント: 20, 年金: 10 }),
      ],
      "all",
    );

    expect(read(history).map(({ label, fill, values }) => ({ label, fill, values }))).toEqual([
      { label: "預金", fill: "fill-series-1", values: [0, 400] },
      { label: "投資信託", fill: "fill-series-2", values: [0, 300] },
      { label: "暗号資産", fill: "fill-series-3", values: [0, 200] },
      { label: "その他", fill: "fill-series-4", values: [50, 30] },
    ]);
  });

  it("hangs a negative amount below zero without eating into the bands above", () => {
    const history = historyIn(
      [
        point("2026-10-31", { 預金: 100, FX: 50, 投資信託: 30 }),
        point("2026-11-30", { 預金: 100, FX: -40, 投資信託: 30 }),
      ],
      "all",
    );

    expect(read(history).map(({ label, above, below }) => ({ label, above, below }))).toEqual([
      {
        label: "預金",
        above: { low: [0, 0], high: [100, 100] },
        below: { low: [0, 0], high: [0, 0] },
      },
      {
        label: "投資信託",
        above: { low: [100, 100], high: [130, 130] },
        below: { low: [0, 0], high: [0, 0] },
      },
      {
        label: "FX",
        above: { low: [130, 130], high: [180, 130] },
        below: { low: [0, -40], high: [0, 0] },
      },
    ]);
  });

  it("keeps a category's color in a range where it is not the largest", () => {
    const points = [
      ...monthly("2020-01", 82, { 投資信託: 100, 預金: 900 }),
      point("2026-11-30", { 投資信託: 900, 預金: 100 }),
    ];

    const year = historyIn(points, "1y");

    expect(year.points).toHaveLength(13);
    expect(year.points[0]?.month).toBe("2025-11");
    expect(year.layers.map((layer) => [layer.label, layer.series.fill])).toEqual([
      ["投資信託", "fill-series-1"],
      ["預金", "fill-series-2"],
    ]);
  });

  it("drops a band that is zero throughout the range", () => {
    const points = [
      point("2020-01-31", { 株式: 500, 預金: 100 }),
      ...monthly("2025-11", 13, { 預金: 100 }),
    ];

    expect(historyIn(points, "all").layers.map((layer) => layer.label)).toEqual(["預金", "株式"]);
    expect(historyIn(points, "1y").layers.map((layer) => layer.label)).toEqual(["預金"]);
  });
});

describe("rangesFor", () => {
  it("offers 1年 and 5年 when the history reaches back past them", () => {
    const ranges = rangesFor(monthly("2013-11", 158));

    expect(ranges).toEqual(["1y", "5y", "all"]);
    expect(defaultRange(ranges)).toBe("5y");
  });

  it("offers only 全期間 when the history is shorter than a year", () => {
    const ranges = rangesFor(monthly("2026-11", 2));

    expect(ranges).toEqual(["all"]);
    expect(defaultRange(ranges)).toBe("all");
  });

  it("leaves out a range that would hold a single point", () => {
    expect(rangesFor([point("2013-11-30", {}), point("2026-11-30", {})])).toEqual(["all"]);
  });
});

describe("amountTicks", () => {
  it("steps by a round amount and includes zero", () => {
    expect(amountTicks(0, 23_000_000, 4)).toEqual([0, 10_000_000, 20_000_000, 30_000_000]);
    expect(amountTicks(-1_200_000, 4_100_000, 4)).toEqual([
      -2_000_000, 0, 2_000_000, 4_000_000, 6_000_000,
    ]);
  });
});

describe("formatAxisYen", () => {
  it.each([
    [0, "0"],
    [5_000, "5,000"],
    [15_000_000, "1,500万"],
    [120_000_000, "1.2億"],
    [-2_000_000, "−200万"],
  ])("reads %d as %s", (amount, label) => {
    expect(formatAxisYen(amount)).toBe(label);
  });
});

describe("timeTicks", () => {
  it("marks years when months would crowd", () => {
    expect(timeTicks(day("2013-11-30"), day("2026-12-03"), 5).map((tick) => tick.label)).toEqual([
      "2015",
      "2020",
      "2025",
    ]);
  });

  it("marks months over a year", () => {
    expect(timeTicks(day("2025-11-30"), day("2026-11-30"), 6)).toEqual([
      { date: "2026-01-01", label: "2026/1" },
      { date: "2026-03-01", label: "2026/3" },
      { date: "2026-05-01", label: "2026/5" },
      { date: "2026-07-01", label: "2026/7" },
      { date: "2026-09-01", label: "2026/9" },
      { date: "2026-11-01", label: "2026/11" },
    ]);
  });
});

describe("nearest", () => {
  it("picks the closest x", () => {
    expect(nearest([0, 10, 30], 18)).toBe(1);
    expect(nearest([0, 10, 30], 21)).toBe(2);
    expect(nearest([0, 10, 30], -5)).toBe(0);
  });
});
