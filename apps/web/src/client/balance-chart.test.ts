import { isoDateSchema, yenSchema, type BalanceSheet } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { labelFits, place, toColumns, type Block } from "./balance-chart.ts";

const date = v.parse(isoDateSchema, "2026-12-01");
const yen = (value: number) => v.parse(yenSchema, value);

function sheet(assets: [string, number][], liabilities: [string, number][]): BalanceSheet {
  const assetTotal = assets.reduce((sum, [, amount]) => sum + amount, 0);
  const liabilityTotal = liabilities.reduce((sum, [, amount]) => sum + amount, 0);
  return {
    assets: {
      date,
      total: yen(assetTotal),
      byCategory: assets.map(([category, amount]) => ({ category, amount: yen(amount) })),
    },
    liabilities: {
      date,
      total: yen(liabilityTotal),
      byCategory: liabilities.map(([category, total]) => ({
        category,
        total: yen(total),
        items: [],
      })),
    },
    netWorth: yen(assetTotal - liabilityTotal),
  };
}

const read = (blocks: Block[]) =>
  blocks.map((block) => `${block.label} ${block.amount} ${block.share}`);
const names = (blocks: Block[]) => blocks.map((block) => `${block.label} ${block.amount}`);
const sumOf = (blocks: Block[]) => blocks.reduce((sum, block) => sum + block.amount, 0);

describe("toColumns", () => {
  it("stacks liabilities over net worth to the height of the assets", () => {
    const columns = toColumns(
      sheet(
        [
          ["投資信託", 600],
          ["預金・現金", 400],
        ],
        [["クレジットカード利用残高", 250]],
      ),
    );
    expect(read(columns?.assets ?? [])).toEqual(["投資信託 600 0.6", "預金・現金 400 0.4"]);
    expect(read(columns?.claims ?? [])).toEqual([
      "クレジットカード利用残高 250 0.25",
      "純資産 750 0.75",
    ]);
  });

  it("marks the shortfall as 債務超過 under the assets when liabilities exceed them", () => {
    const columns = toColumns(
      sheet(
        [["預金・現金", 300]],
        [
          ["ローン", 300],
          ["クレジットカード利用残高", 200],
        ],
      ),
    );
    expect(read(columns?.assets ?? [])).toEqual(["預金・現金 300 0.6", "債務超過 200 0.4"]);
    expect(read(columns?.claims ?? [])).toEqual([
      "ローン 300 0.6",
      "クレジットカード利用残高 200 0.4",
    ]);
  });

  it("fills the right column with net worth when there is no debt", () => {
    const columns = toColumns(sheet([["預金・現金", 500]], [["ローン", 0]]));
    expect(read(columns?.claims ?? [])).toEqual(["純資産 500 1"]);
  });

  it("folds liabilities past three into その他", () => {
    const columns = toColumns(
      sheet(
        [["預金・現金", 1000]],
        [
          ["a", 40],
          ["b", 30],
          ["c", 20],
          ["d", 10],
        ],
      ),
    );
    expect(columns?.claims.map((block) => `${block.label} ${block.amount}`)).toEqual([
      "a 40",
      "b 30",
      "その他 30",
      "純資産 900",
    ]);
  });

  it("draws nothing for an empty sheet", () => {
    expect(toColumns(sheet([], []))).toBeNull();
  });

  // A row below zero moves to the other column as a positive block, so both
  // columns add up to the same total and the net block is the sheet's net worth.
  it.each([
    {
      name: "a liability below zero, net worth above zero",
      assets: [["投資信託", 1_000_000]],
      liabilities: [
        ["住宅ローン", 500_000],
        ["カード", -100_000],
      ],
      left: ["投資信託 1000000", "カード（マイナス） 100000"],
      right: ["住宅ローン 500000", "純資産 600000"],
    },
    {
      name: "an asset below zero, net worth above zero",
      assets: [
        ["投資信託", 1_000_000],
        ["FX", -200_000],
      ],
      liabilities: [["住宅ローン", 300_000]],
      left: ["投資信託 1000000"],
      right: ["住宅ローン 300000", "FX（マイナス） 200000", "純資産 500000"],
    },
    {
      name: "an asset below zero, net worth below zero",
      assets: [
        ["預金", 100_000],
        ["FX", -50_000],
      ],
      liabilities: [["住宅ローン", 300_000]],
      left: ["預金 100000", "債務超過 250000"],
      right: ["住宅ローン 300000", "FX（マイナス） 50000"],
    },
    {
      name: "the only liability below zero",
      assets: [["預金", 100_000]],
      liabilities: [["カード", -20_000]],
      left: ["預金 100000", "カード（マイナス） 20000"],
      right: ["純資産 120000"],
    },
    {
      name: "a liability below zero, net worth below zero",
      assets: [["預金・現金", 100]],
      liabilities: [
        ["住宅ローン", 400],
        ["カード", -50],
      ],
      left: ["預金・現金 100", "カード（マイナス） 50", "債務超過 250"],
      right: ["住宅ローン 400"],
    },
  ] satisfies {
    name: string;
    assets: [string, number][];
    liabilities: [string, number][];
    left: string[];
    right: string[];
  }[])("books $name on the other side", ({ assets, liabilities, left, right }) => {
    const input = sheet(assets, liabilities);
    const columns = toColumns(input);
    expect(names(columns?.assets ?? [])).toEqual(left);
    expect(names(columns?.claims ?? [])).toEqual(right);
    expect(sumOf(columns?.assets ?? [])).toBe(sumOf(columns?.claims ?? []));
    const net = [...(columns?.assets ?? []), ...(columns?.claims ?? [])].find(
      (block) => block.label === "純資産" || block.label === "債務超過",
    );
    expect(net?.label === "債務超過" ? -net.amount : net?.amount).toBe(input.netWorth);
  });
});

const blocks = (...shares: number[]): Block[] =>
  shares.map((share, index) => ({
    label: `${index}`,
    amount: share,
    share,
    series: { fill: "", swatch: "", ink: "" },
  }));
const extents = (placed: ReturnType<typeof place>) =>
  placed.map(({ y, height }) => [Number(y.toFixed(2)), Number(height.toFixed(2))]);

describe("place", () => {
  it("draws each block at its true height", () => {
    expect(extents(place(blocks(0.75, 0.25), 280, 3))).toEqual([
      [0, 210],
      [210, 70],
    ]);
  });

  it("keeps a small block that clears the minimum at its true height", () => {
    expect(extents(place(blocks(1 - 4.41 / 280, 4.41 / 280), 280, 3))).toEqual([
      [0, 275.59],
      [275.59, 4.41],
    ]);
  });

  it("raises tiny blocks to the minimum out of the largest, keeping the column height", () => {
    expect(extents(place(blocks(0.001, 0.995, 0.004), 280, 3))).toEqual([
      [0, 3],
      [3, 274],
      [277, 3],
    ]);
  });
});

describe("labelFits", () => {
  it("fits a label in a roomy block", () => {
    expect(labelFits("投資信託", "¥2,000,000", 300, 80)).toBe(true);
  });

  it("leaves a block too short for two lines to the legend", () => {
    expect(labelFits("投資信託", "¥2,000,000", 300, 30)).toBe(false);
  });

  it("leaves a name wider than its column to the legend", () => {
    expect(labelFits("クレジットカード利用残高", "¥120,000", 120, 80)).toBe(false);
  });

  it("counts a symbol outside ASCII as a full em", () => {
    expect(labelFits("ABCDEFGH", "¥1,000", 100, 80)).toBe(true);
    expect(labelFits("★★★★★★★★", "¥1,000", 100, 80)).toBe(false);
    expect(labelFits("①②③④⑤⑥⑦⑧", "¥1,000", 100, 80)).toBe(false);
  });
});
