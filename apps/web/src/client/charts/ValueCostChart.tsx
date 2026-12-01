import type { InvestmentHistoryPoint } from "@asset-dashboard/db/types";
import { formatAxisMonth } from "../dates.ts";
import { formatYen } from "../money.ts";
import { Amount } from "../ui.tsx";

const W = 1100;
const TOP = 20;
const BOTTOM = 200;
const AXIS_LABELS = 5;

// Value as a solid line over cost as a dashed one, with the gap between
// them tinted. Both share one scale. A single month has no line to draw,
// so it shows as two dots with their amounts.
export function ValueCostChart({ points }: { points: InvestmentHistoryPoint[] }) {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return null;

  const all = points.flatMap((point) => [point.value, point.cost]);
  const low = Math.min(...all) * 0.95;
  const span = Math.max(...all) * 1.02 - low || 1;
  const single = points.length === 1;
  const step = single ? 0 : W / (points.length - 1);
  const yOf = (amount: number) => BOTTOM - ((amount - low) / span) * (BOTTOM - TOP);
  const xy = (index: number, amount: number) => `${index * step},${yOf(amount)}`;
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
        {single ? (
          <>
            <Dot y={yOf(first.cost)} className="stroke-muted" />
            <Dot y={yOf(first.value)} className="stroke-accent" />
          </>
        ) : (
          <>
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
          </>
        )}
      </svg>
      {single && (
        <p className="m-0 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted">
          <span>
            評価額 <Amount value={first.value} className="text-ink" />
          </span>
          <span>
            取得額 <Amount value={first.cost} className="text-ink" />
          </span>
        </p>
      )}
      <div
        aria-hidden
        className={`num flex text-[11px] text-muted ${single ? "justify-center" : "justify-between"}`}
      >
        {axis.map((index) => (
          <span key={index}>{formatAxisMonth(points[index]?.month ?? first.month)}</span>
        ))}
      </div>
    </div>
  );
}

// A round dot at the middle of the chart: a zero-length line with round
// caps, which stays round where the stretched viewBox would squash a circle.
function Dot({ y, className }: { y: number; className: string }) {
  return (
    <line
      x1={W / 2}
      x2={W / 2}
      y1={y}
      y2={y}
      strokeWidth={10}
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
      className={className}
    />
  );
}
