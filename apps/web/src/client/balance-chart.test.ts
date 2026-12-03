import { isoDateSchema, yenSchema, type BalanceSheet } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { labelFits, toColumns } from "./balance-chart.ts";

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

const read = (blocks: { label: string; amount: number; top: number; height: number }[]) =>
  blocks.map((block) => `${block.label} ${block.amount} ${block.top}+${block.height}`);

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
    expect(read(columns?.assets ?? [])).toEqual(["投資信託 600 0+0.6", "預金・現金 400 0.6+0.4"]);
    expect(read(columns?.claims ?? [])).toEqual([
      "クレジットカード利用残高 250 0+0.25",
      "純資産 750 0.25+0.75",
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
    expect(read(columns?.assets ?? [])).toEqual(["預金・現金 300 0+0.6", "債務超過 200 0.6+0.4"]);
    expect(read(columns?.claims ?? [])).toEqual([
      "ローン 300 0+0.6",
      "クレジットカード利用残高 200 0.6+0.4",
    ]);
  });

  it("fills the right column with net worth when there is no debt", () => {
    const columns = toColumns(sheet([["預金・現金", 500]], [["ローン", 0]]));
    expect(read(columns?.claims ?? [])).toEqual(["純資産 500 0+1"]);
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
});

describe("labelFits", () => {
  it("fits a label in a roomy block", () => {
    expect(labelFits("投資信託", "¥2,000,000", 300, 80)).toBe(true);
  });

  it("leaves a block too short for two lines to the tooltip", () => {
    expect(labelFits("投資信託", "¥2,000,000", 300, 30)).toBe(false);
  });

  it("leaves a name wider than its column to the tooltip", () => {
    expect(labelFits("クレジットカード利用残高", "¥120,000", 120, 80)).toBe(false);
  });
});
