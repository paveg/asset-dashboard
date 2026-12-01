import { formatPercent } from "../money.ts";

// The four series colors, darkest first, as fills for the bar and
// backgrounds for the legend swatches.
export const SERIES = [
  { fill: "fill-series-1", swatch: "bg-series-1" },
  { fill: "fill-series-2", swatch: "bg-series-2" },
  { fill: "fill-series-3", swatch: "bg-series-3" },
  { fill: "fill-series-4", swatch: "bg-series-4" },
] as const;

export type Slice = { label: string; amount: number; series: (typeof SERIES)[number] };

const W = 1000;
const GAP = 3;

// One bar split by share. The caller lists the same slices as a legend.
export function AllocationBar({ slices, total }: { slices: Slice[]; total: number }) {
  const label = slices
    .map((slice) => `${slice.label} ${formatPercent(slice.amount / total, "negative", 0)}`)
    .join("、");
  const usable = W - GAP * (slices.length - 1);
  const widths = slices.map((slice) => (slice.amount / total) * usable);
  const rects = slices.map((slice, index) => ({
    slice,
    x: widths.slice(0, index).reduce((left, width) => left + width + GAP, 0),
    width: widths[index] ?? 0,
  }));
  return (
    <svg
      viewBox={`0 0 ${W} 10`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`資産配分: ${label}`}
      className="block h-2.5 w-full overflow-hidden rounded-[5px]"
    >
      {rects.map(({ slice, x: left, width }) => (
        <rect key={slice.label} x={left} width={width} height={10} className={slice.series.fill} />
      ))}
    </svg>
  );
}
