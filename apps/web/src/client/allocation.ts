export type Series = { fill: string; swatch: string; ink: string };
export type Colors = readonly [Series, ...Series[]];

// The four asset colors, darkest first, as fills for the bars, backgrounds
// for the legend swatches, and the text color for a label set on the fill.
export const SERIES: Colors = [
  { fill: "fill-series-1", swatch: "bg-series-1", ink: "fill-surface" },
  { fill: "fill-series-2", swatch: "bg-series-2", ink: "fill-surface" },
  { fill: "fill-series-3", swatch: "bg-series-3", ink: "fill-ink" },
  { fill: "fill-series-4", swatch: "bg-series-4", ink: "fill-ink" },
];

export type Slice = { label: string; amount: number; series: Series };

export const OTHER = "その他";

// The rows come largest first, one per category. As many as there are
// colors show as they are. Past that, all but the last color stay and the
// rest merge into その他, together with a category of that name, so no two
// slices share a label.
export function toSlices(
  rows: { category: string; amount: number }[],
  series: Colors = SERIES,
): Slice[] {
  const last = series.length - 1;
  const colorAt = (index: number) => series[Math.min(index, last)] ?? series[0];
  if (rows.length <= series.length) {
    return rows.map((row, index) => ({
      label: row.category,
      amount: row.amount,
      series: colorAt(index),
    }));
  }
  const head = rows.filter((row) => row.category !== OTHER).slice(0, last);
  const rest = rows.filter((row) => !head.includes(row));
  return [
    ...head.map((row, index) => ({
      label: row.category,
      amount: row.amount,
      series: colorAt(index),
    })),
    { label: OTHER, amount: rest.reduce((sum, row) => sum + row.amount, 0), series: colorAt(last) },
  ];
}

// The slices the balance sheet draws for one date's categories, largest
// first: those above zero. The rows below zero show elsewhere.
export function positiveSlices(
  rows: { category: string; amount: number }[],
  series: Colors = SERIES,
): Slice[] {
  return toSlices(
    rows.filter((row) => row.amount > 0),
    series,
  );
}
