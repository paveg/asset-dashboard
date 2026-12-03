import type { BalanceSheet } from "@asset-dashboard/db/types";
import { toSlices, type Colors, type Series } from "./allocation.ts";

// Liabilities are gray, so the colored column is the one the user owns.
const DEBT: Colors = [
  { fill: "fill-debt-1", swatch: "bg-debt-1", ink: "fill-surface" },
  { fill: "fill-debt-2", swatch: "bg-debt-2", ink: "fill-ink" },
  { fill: "fill-debt-3", swatch: "bg-debt-3", ink: "fill-ink" },
];
const NET_WORTH: Series = { fill: "fill-gain", swatch: "bg-gain", ink: "fill-surface" };
const DEFICIT: Series = { fill: "fill-loss/15", swatch: "bg-loss/15", ink: "fill-loss" };

// One block of a column. `top` and `height` are shares of the taller
// column, so both columns stand on the same scale.
export type Block = {
  label: string;
  amount: number;
  series: Series;
  top: number;
  height: number;
};

export type Columns = { assets: Block[]; claims: Block[] };

// The balance sheet as two columns read top down. Assets on the left. On the
// right, liabilities over net worth. When liabilities exceed assets, net
// worth is negative and shows as 債務超過 under the assets instead, so the
// left column falls short by exactly that much.
export function toColumns(sheet: BalanceSheet): Columns | null {
  const assets = toSlices(sheet.assets.byCategory.filter((row) => row.amount > 0));
  const debts = toSlices(
    sheet.liabilities.byCategory
      .map((group) => ({ category: group.category, amount: group.total }))
      .filter((row) => row.amount > 0),
    DEBT,
  );
  const net = sheet.netWorth;
  const left = net < 0 ? [...assets, { label: "債務超過", amount: -net, series: DEFICIT }] : assets;
  const right = net > 0 ? [...debts, { label: "純資産", amount: net, series: NET_WORTH }] : debts;
  const scale = Math.max(sumOf(left), sumOf(right));
  if (scale === 0) return null;
  return { assets: stack(left, scale), claims: stack(right, scale) };
}

function stack(parts: Omit<Block, "top" | "height">[], scale: number): Block[] {
  let top = 0;
  return parts.map((part) => {
    const block = { ...part, top, height: part.amount / scale };
    top += block.height;
    return block;
  });
}

function sumOf(parts: { amount: number }[]) {
  return parts.reduce((sum, part) => sum + part.amount, 0);
}

// The label on a block is its name over its amount. Sizes are in pixels.
export const LABEL = { name: 11, amount: 12, line: 15, padX: 8, padY: 6 } as const;

// Whether a block of this size holds its label without clipping. Text is not
// measured, so a full-width character counts as 1em and anything narrower
// as 0.6em, which errs toward leaving the label to the tooltip.
export function labelFits(name: string, amount: string, width: number, height: number): boolean {
  const textWidth = Math.max(widthOf(name, LABEL.name), widthOf(amount, LABEL.amount));
  return textWidth + LABEL.padX * 2 <= width && LABEL.line * 2 + LABEL.padY * 2 <= height;
}

function widthOf(text: string, size: number) {
  const wide = text.replace(/[ -\u2e7f]/g, "").length;
  return (wide + (text.length - wide) * 0.6) * size;
}
