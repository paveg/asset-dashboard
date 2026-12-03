import type { BalanceSheet } from "@asset-dashboard/db/types";
import { toSlices, type Colors, type Series, type Slice } from "./allocation.ts";

// Liabilities are gray, so the colored column is the one the user owns.
const DEBT: Colors = [
  { fill: "fill-debt-1", swatch: "bg-debt-1", ink: "fill-surface" },
  { fill: "fill-debt-2", swatch: "bg-debt-2", ink: "fill-ink" },
  { fill: "fill-debt-3", swatch: "bg-debt-3", ink: "fill-ink" },
];
const NET_WORTH: Series = { fill: "fill-gain", swatch: "bg-gain", ink: "fill-surface" };
const DEFICIT: Series = { fill: "fill-loss/15", swatch: "bg-loss/15", ink: "fill-loss" };

// Rows that came out below zero, drawn on the other side.
const REVERSED: Series = { fill: "fill-muted/30", swatch: "bg-muted/30", ink: "fill-ink" };

// One block of a column. `share` is its part of the column total, which both
// columns have in common.
export type Block = { label: string; amount: number; series: Series; share: number };

export type Columns = { assets: Block[]; claims: Block[] };

// The balance sheet as two columns read top down. Assets on the left. On the
// right, liabilities over net worth. A row below zero moves to the other
// side as a positive amount, the way a ledger books it: an asset below zero
// owes, and a liability below zero is owed. Net worth is what the right side
// lacks to match the left. When it is negative it shows as 債務超過 under
// the assets instead. Either way both columns add up to the same total.
export function toColumns(sheet: BalanceSheet): Columns | null {
  const assetRows = sheet.assets.byCategory;
  const debtRows = sheet.liabilities.byCategory.map((group) => ({
    category: group.category,
    amount: group.total,
  }));
  const left = [...toSlices(positive(assetRows)), ...reversed(debtRows)];
  const right = [...toSlices(positive(debtRows), DEBT), ...reversed(assetRows)];
  const net = sumOf(amounts(left)) - sumOf(amounts(right));
  if (net < 0) left.push({ label: "債務超過", amount: -net, series: DEFICIT });
  if (net > 0) right.push({ label: "純資産", amount: net, series: NET_WORTH });
  const total = sumOf(amounts(left));
  if (total === 0) return null;
  const withShare = (part: Slice) => ({ ...part, share: part.amount / total });
  return { assets: left.map(withShare), claims: right.map(withShare) };
}

type Row = { category: string; amount: number };

function positive(rows: Row[]) {
  return rows.filter((row) => row.amount > 0);
}

function reversed(rows: Row[]): Slice[] {
  return rows
    .filter((row) => row.amount < 0)
    .map((row) => ({
      label: `${row.category}（マイナス）`,
      amount: -row.amount,
      series: REVERSED,
    }));
}

export type Placed = { block: Block; y: number; height: number };

// Where each block of a column sits, in pixels from the top of a column this
// tall. Every block is at least `min` tall so none vanishes. The largest
// block gives up what that adds, so the column keeps its exact height.
export function place(blocks: Block[], height: number, min: number): Placed[] {
  const exact = blocks.map((block) => block.share * height);
  const sizes = exact.map((size) => Math.max(size, min));
  const largest = exact.indexOf(Math.max(...exact));
  sizes[largest] = (sizes[largest] ?? 0) - (sumOf(sizes) - sumOf(exact));
  let y = 0;
  return blocks.map((block, index) => {
    const placed = { block, y, height: sizes[index] ?? 0 };
    y += placed.height;
    return placed;
  });
}

function sumOf(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0);
}

function amounts(parts: Slice[]) {
  return parts.map((part) => part.amount);
}

// The label on a block is its name over its amount. Sizes are in pixels.
export const LABEL = { name: 11, amount: 12, line: 15, padX: 8, padY: 6 } as const;

// Whether a block of this size holds its label without clipping. Text is not
// measured, so printable ASCII counts as 0.6em and every other character as
// 1em, which errs toward leaving the label to the legend.
export function labelFits(name: string, amount: string, width: number, height: number): boolean {
  const textWidth = Math.max(widthOf(name, LABEL.name), widthOf(amount, LABEL.amount));
  return textWidth + LABEL.padX * 2 <= width && LABEL.line * 2 + LABEL.padY * 2 <= height;
}

export function widthOf(text: string, size: number) {
  const wide = text.replace(/[ -~]/g, "").length;
  return (wide + (text.length - wide) * 0.6) * size;
}
