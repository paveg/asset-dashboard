// The four series colors, darkest first, as fills for the bar and
// backgrounds for the legend swatches.
export const SERIES = [
  { fill: "fill-series-1", swatch: "bg-series-1" },
  { fill: "fill-series-2", swatch: "bg-series-2" },
  { fill: "fill-series-3", swatch: "bg-series-3" },
  { fill: "fill-series-4", swatch: "bg-series-4" },
] as const;

export type Slice = { label: string; amount: number; series: (typeof SERIES)[number] };

const OTHER = "その他";

// The rows come largest first, one per category. Up to four show as they
// are. Past four, the three largest stay and the rest merge into その他,
// together with a category of that name, so no two slices share a label.
export function toSlices(rows: { category: string; amount: number }[]): Slice[] {
  if (rows.length <= SERIES.length) {
    return rows.map((row, index) => ({
      label: row.category,
      amount: row.amount,
      series: SERIES[index] ?? SERIES[3],
    }));
  }
  const head = rows.filter((row) => row.category !== OTHER).slice(0, SERIES.length - 1);
  const rest = rows.filter((row) => !head.includes(row));
  return [
    ...head.map((row, index) => ({
      label: row.category,
      amount: row.amount,
      series: SERIES[index] ?? SERIES[3],
    })),
    { label: OTHER, amount: rest.reduce((sum, row) => sum + row.amount, 0), series: SERIES[3] },
  ];
}
