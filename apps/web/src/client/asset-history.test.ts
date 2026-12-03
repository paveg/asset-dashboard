import {
  isoDateSchema,
  yearMonthSchema,
  yenSchema,
  type NetWorthHistoryPoint,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { toColumns } from "./balance-chart.ts";
import {
  amountTicks,
  dayOf,
  defaultRange,
  formatAxisYen,
  historyIn,
  pointAt,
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
    plus: layer.plus,
    minus: layer.minus,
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
        plus: [100, 500],
        minus: [0, 0],
        above: { low: [0, 0], high: [100, 500] },
        below: { low: [0, 0], high: [0, 0] },
      },
      {
        label: "預金",
        fill: "fill-series-2",
        plus: [300, 200],
        minus: [0, 0],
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

    expect(read(history).map(({ label, fill, plus }) => ({ label, fill, plus }))).toEqual([
      { label: "預金", fill: "fill-series-1", plus: [0, 400] },
      { label: "投資信託", fill: "fill-series-2", plus: [0, 300] },
      { label: "暗号資産", fill: "fill-series-3", plus: [0, 200] },
      { label: "その他", fill: "fill-series-4", plus: [50, 30] },
    ]);
  });

  it("hangs a category below zero today under zero, in その他, without eating into the bands above", () => {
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
        label: "その他",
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

    expect(historyIn(points, "all").layers.map((layer) => layer.label)).toEqual(["預金", "その他"]);
    expect(historyIn(points, "1y").layers.map((layer) => layer.label)).toEqual(["預金"]);
  });
});

// What the chart draws for a band at each point: how far it reaches above
// zero and below it.
const drawn = ({ layers }: History) =>
  layers.map((layer) => ({
    label: layer.label,
    above: layer.above.high.map((high, index) => high - (layer.above.low[index] ?? 0)),
    below: layer.below.low.map((low, index) => low - (layer.below.high[index] ?? 0)),
  }));

// The asset blocks the balance sheet draws for the latest point, leaving out
// the rows below zero it moves to the other side.
function balanceSheetOf(latest: NetWorthHistoryPoint) {
  const columns = toColumns({
    assets: { date: latest.date, total: latest.total, byCategory: latest.byCategory },
    liabilities: { date: null, total: v.parse(yenSchema, 0), byCategory: [] },
    netWorth: latest.total,
  });
  return (columns?.assets ?? [])
    .filter((block) => !block.label.endsWith("（マイナス）"))
    .map((block) => [block.label, block.series.fill]);
}

const sumOf = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

const bands = (history: History) => history.layers.map((layer) => [layer.label, layer.series.fill]);

describe("historyIn names categories as the balance sheet does", () => {
  it("leaves a category below zero today out of the named ones", () => {
    const latest = point("2026-12-03", { 預金: 400, 投資信託: 300, 株式: 200, 年金: 100, FX: -50 });
    const history = historyIn([point("2026-11-30", { 預金: 1 }), latest], "all");

    expect(bands(history)).toEqual([
      ["預金", "fill-series-1"],
      ["投資信託", "fill-series-2"],
      ["株式", "fill-series-3"],
      ["年金", "fill-series-4"],
      ["その他", "fill-muted/40"],
    ]);
    expect(bands(history).slice(0, 4)).toEqual(balanceSheetOf(latest));
  });

  it("puts a category gone today into その他 in a color no named band has", () => {
    const latest = point("2026-12-03", { 預金: 400, 投資信託: 300, 株式: 200, 年金: 100 });
    const history = historyIn(
      [
        point("2026-11-30", { 預金: 400, 投資信託: 300, 株式: 200, 年金: 100, 暗号資産: 50 }),
        latest,
      ],
      "all",
    );

    expect(bands(history)).toEqual([...balanceSheetOf(latest), ["その他", "fill-muted/40"]]);
    expect(history.layers.at(-1)?.plus).toEqual([50, 0]);
  });

  it("shows exactly the balance sheet's bands when the gone category is 0 in the range", () => {
    const rows = { 預金: 500, 投資信託: 400, 年金: 300, ポイント: 100 };
    const points = [
      point("2020-12-31", { ...rows, 債券: 200 }),
      point("2026-11-30", rows),
      point("2026-12-03", rows),
    ];
    const listedAtZero = [
      point("2026-11-30", { ...rows, 債券: 0 }),
      point("2026-12-03", { ...rows, 債券: 0 }),
    ];

    const sheet = balanceSheetOf(point("2026-12-03", rows));

    expect(bands(historyIn(points, "1y"))).toEqual(sheet);
    expect(bands(historyIn(listedAtZero, "all"))).toEqual(sheet);
  });

  it("folds into the balance sheet's その他 and keeps its color", () => {
    const latest = point("2026-12-03", {
      預金: 500,
      株式: 300,
      投資信託: 200,
      年金: 100,
      債券: 80,
    });
    const history = historyIn([point("2016-12-31", { 預金: 400, 暗号資産: 70 }), latest], "all");

    expect(bands(history)).toEqual(balanceSheetOf(latest));
    expect(history.layers.at(-1)).toMatchObject({ label: "その他", plus: [70, 180] });
  });
});

describe("historyIn stacks each member of その他 by its own sign", () => {
  it("draws a negative member below zero without cancelling a positive one", () => {
    const rows = { 預金: 500, 株式: 300, 投資信託: 200, 年金: 100, 債券: 80, ポイント: -180 };
    const history = historyIn([point("2026-11-30", rows), point("2026-12-03", rows)], "all");

    expect(drawn(history).at(-1)).toEqual({
      label: "その他",
      above: [180, 180],
      below: [-180, -180],
    });
    expect(history.layers.at(-1)).toMatchObject({ plus: [180, 180], minus: [-180, -180] });
  });

  it("keeps both parts of a band whose members net to zero", () => {
    const latest = point("2026-12-03", {
      預金: 400,
      投資信託: 300,
      株式: 200,
      年金: 60,
      債券: 50,
      FX: -110,
    });
    const history = historyIn([point("2026-11-30", { 預金: 400 }), latest], "all");

    expect(drawn(history).at(-1)).toEqual({ label: "その他", above: [0, 110], below: [0, -110] });
  });

  it("draws every amount: the stack reaches the sum of what is above zero and of what is below", () => {
    const points = [
      point("2026-10-31", { 預金: 400, 投資信託: 300, 株式: 200, 年金: 100, FX: 30, 債券: -20 }),
      point("2026-11-30", { 預金: 400, 投資信託: 300, 株式: 200, 年金: 100, FX: -60, 債券: 40 }),
      point("2026-12-03", { 預金: 400, 投資信託: 300, 株式: 200, 年金: 100, 債券: 10, FX: -5 }),
    ];
    const history = historyIn(points, "all");

    points.forEach((p, index) => {
      const amounts = p.byCategory.map((row) => row.amount);
      const parts = drawn(history);
      expect(sumOf(parts.map((part) => part.above[index] ?? 0))).toBe(
        sumOf(amounts.filter((a) => a > 0)),
      );
      expect(sumOf(parts.map((part) => part.below[index] ?? 0))).toBe(
        sumOf(amounts.filter((a) => a < 0)),
      );
    });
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

describe("pointAt", () => {
  it("picks the closest x", () => {
    expect(pointAt([0, 10, 30], 18)).toBe(1);
    expect(pointAt([0, 10, 30], 21)).toBe(2);
    expect(pointAt([0, 10, 30], -5)).toBe(0);
  });

  it("reaches every point a pixel at a time, even one drawn under a pixel from the next", () => {
    // 全期間 on a phone: 13 years of month ends and today's date in 270px,
    // wherever the plot falls between two pixels. The point picked is never
    // more than 2px further from the pointer than the nearest one drawn.
    const points = [...monthly("2013-11", 157), point("2026-12-03", {})];
    const start = dayOf(day("2013-11-30"));
    const days = dayOf(day("2026-12-03")) - start;
    for (const offset of Array.from({ length: 50 }, (_, index) => index / 50)) {
      const xs = points.map((p) => 40 + offset + ((dayOf(p.date) - start) / days) * 270);
      const reached = new Set<number>();
      for (let x = 40; x <= 316; x++) {
        const index = pointAt(xs, x);
        reached.add(index);
        const closest = Math.min(...xs.map((candidate) => Math.abs(candidate - x)));
        expect(Math.abs((xs[index] ?? 0) - x)).toBeLessThanOrEqual(closest + 2);
      }

      expect((xs.at(-1) ?? 0) - (xs.at(-2) ?? 0)).toBeLessThan(1);
      expect([offset, reached.size]).toEqual([offset, points.length]);
    }
  });
});
