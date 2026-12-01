import { describe, expect, it } from "vitest";
import { toSlices } from "./allocation.ts";

const labels = (rows: { category: string; amount: number }[]) =>
  toSlices(rows).map((slice) => `${slice.label} ${slice.amount}`);

describe("toSlices", () => {
  it("shows up to four categories as they are", () => {
    expect(
      labels([
        { category: "投資信託", amount: 2_000_000 },
        { category: "その他", amount: 900_000 },
        { category: "預金・現金", amount: 800_000 },
      ]),
    ).toEqual(["投資信託 2000000", "その他 900000", "預金・現金 800000"]);
  });

  it("merges a real その他 into the bucket for the small categories", () => {
    const slices = toSlices([
      { category: "投資信託", amount: 2_000_000 },
      { category: "その他", amount: 900_000 },
      { category: "預金・現金", amount: 800_000 },
      { category: "株式(現物)", amount: 200_000 },
      { category: "年金", amount: 100_000 },
      { category: "ポイント", amount: 3_000 },
    ]);
    expect(slices.map((slice) => `${slice.label} ${slice.amount}`)).toEqual([
      "投資信託 2000000",
      "預金・現金 800000",
      "株式(現物) 200000",
      "その他 1003000",
    ]);
    expect(new Set(slices.map((slice) => slice.label)).size).toBe(slices.length);
  });

  it("keeps the total when it groups", () => {
    const rows = [5, 4, 3, 2, 1].map((amount) => ({ category: `c${amount}`, amount }));
    const total = toSlices(rows).reduce((sum, slice) => sum + slice.amount, 0);
    expect(total).toBe(15);
    expect(labels(rows).at(-1)).toBe("その他 3");
  });
});
