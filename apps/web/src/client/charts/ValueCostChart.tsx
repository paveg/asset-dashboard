import type { InvestmentHistoryPoint } from "@asset-dashboard/db/types";
import { formatAxisMonth } from "../dates.ts";
import { formatYen } from "../money.ts";

const W = 1100;
const TOP = 20;
const BOTTOM = 200;
const AXIS_LABELS = 5;

// Value as a solid line over cost as a dashed one, with the gap between
// them tinted. Both share one scale.
export function ValueCostChart({ points }: { points: InvestmentHistoryPoint[] }) {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return null;

  const all = points.flatMap((point) => [point.value, point.cost]);
  const low = Math.min(...all) * 0.95;
  const span = Math.max(...all) * 1.02 - low || 1;
  const step = points.length > 1 ? W / (points.length - 1) : 0;
  const xy = (index: number, amount: number) =>
    `${index * step},${BOTTOM - ((amount - low) / span) * (BOTTOM - TOP)}`;
  const value = points.map((point, index) => xy(index, point.value));
  const cost = points.map((point, index) => xy(index, point.cost));
  const area = [...value, ...cost.toReversed()];

  const label =
    `${points.length}か月で評価額は${formatYen(first.value)}から${formatYen(last.value)}、` +
    `取得額は${formatYen(first.cost)}から${formatYen(last.cost)}`;
  const labelCount = Math.min(points.length, AXIS_LABELS);
  const axis = Array.from({ length: labelCount }, (_, index) =>
    labelCount === 1 ? 0 : Math.round((index * (points.length - 1)) / (labelCount - 1)),
  );

  return (
    <div className="flex flex-col gap-1.5">
      <svg
        viewBox={`0 0 ${W} 220`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
        className="block h-40 w-full md:h-[200px]"
      >
        <line
          x1={0}
          x2={W}
          y1={BOTTOM}
          y2={BOTTOM}
          vectorEffect="non-scaling-stroke"
          className="stroke-border"
        />
        <polygon points={area.join(" ")} className="fill-accent/8" />
        <polyline
          points={cost.join(" ")}
          fill="none"
          strokeWidth={1.5}
          strokeDasharray="5 5"
          vectorEffect="non-scaling-stroke"
          className="stroke-muted"
        />
        <polyline
          points={value.join(" ")}
          fill="none"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          className="stroke-accent"
        />
      </svg>
      <div aria-hidden className="num flex justify-between text-[11px] text-muted">
        {axis.map((index) => (
          <span key={index}>{formatAxisMonth(points[index]?.month ?? first.month)}</span>
        ))}
      </div>
    </div>
  );
}
