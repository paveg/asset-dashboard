import type { NetWorthHistoryPoint } from "@asset-dashboard/db/types";
import { useElementSize } from "@mantine/hooks";
import { CalendarDays } from "lucide-react";
import { useMemo, useState, type Dispatch, type PointerEvent, type SetStateAction } from "react";
import {
  amountTicks,
  dayOf,
  defaultRange,
  formatAxisYen,
  historyIn,
  pointAt,
  RANGES,
  rangesFor,
  timeTicks,
  type Layer,
  type RangeKey,
  type Span,
} from "../asset-history.ts";
import { widthOf } from "../balance-chart.ts";
import { formatAxisMonth, formatDate } from "../dates.ts";
import { formatYen } from "../money.ts";
import { Amount, CardTitle } from "../ui.tsx";

const TOP = 8;
const AXIS = 24;
const RIGHT = 6;
const TICK_FONT = 11;
// The least room each date label on the time axis gets.
const TICK_SPACING = 64;

// Asset categories stacked over time, largest at the bottom. The readout
// above and the legend below show the point the scrubber is on, the latest
// one until a pointer, a tap, a drag or the arrow keys move it.
export function AssetHistoryChart({ points }: { points: NetWorthHistoryPoint[] }) {
  const ranges = useMemo(() => rangesFor(points), [points]);
  const [range, setRange] = useState(() => defaultRange(ranges));
  const [active, setActive] = useState<number | null>(null);
  const history = useMemo(() => historyIn(points, range), [points, range]);
  const shown = history.points;
  const index = Math.min(active ?? shown.length - 1, shown.length - 1);
  const current = shown[index];
  const first = shown[0];

  const choose = (key: RangeKey) => {
    setRange(key);
    setActive(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <CardTitle>資産推移</CardTitle>
        {ranges.length > 1 && <RangeSwitch ranges={ranges} value={range} onChange={choose} />}
      </div>
      {current && first && (
        <div className="flex flex-col gap-1">
          <span className="num flex items-center gap-1.5 text-xs text-muted">
            <CalendarDays size={14} strokeWidth={1.75} aria-hidden />
            {formatDate(current.date)}
          </span>
          <Amount value={current.total} className="text-2xl font-semibold" />
          {index > 0 && (
            <span className="text-[13px] text-muted">
              {formatAxisMonth(first.month)}から{" "}
              <Amount value={current.total - first.total} sign="always" className="text-ink" />
            </span>
          )}
        </div>
      )}
      <Plot
        points={shown}
        layers={history.layers}
        active={active === null ? null : index}
        onActive={setActive}
      />
      <ul className="m-0 grid list-none grid-cols-1 gap-x-8 p-0 text-[13px] sm:grid-cols-2">
        {history.layers.map((layer) => {
          const plus = layer.plus[index] ?? 0;
          const minus = layer.minus[index] ?? 0;
          const amount = plus + minus;
          return (
            <li
              key={layer.label}
              className="flex flex-wrap items-center gap-x-2.5 border-b border-border py-2.5 last:border-b-0 sm:[&:nth-last-child(2):nth-child(odd)]:border-b-0"
            >
              <span
                aria-hidden
                className={`size-2.5 shrink-0 rounded-[3px] ${layer.series.swatch}`}
              />
              <span className="min-w-0 grow truncate">{layer.label}</span>
              <Amount value={amount} tone={amount === 0 ? "muted" : undefined} />
              {plus !== 0 && minus !== 0 && (
                <span className="basis-full text-right text-xs text-muted">
                  内訳 <Amount value={plus} sign="always" /> / <Amount value={minus} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RangeSwitch({
  ranges,
  value,
  onChange,
}: {
  ranges: RangeKey[];
  value: RangeKey;
  onChange: (key: RangeKey) => void;
}) {
  return (
    <fieldset
      aria-label="期間"
      className="m-0 flex min-w-0 shrink-0 rounded-lg border-0 bg-bg p-0.5"
    >
      {RANGES.filter(({ key }) => ranges.includes(key)).map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={`h-8 cursor-pointer rounded-md px-3 text-xs ${
            key === value ? "bg-surface font-bold text-ink shadow-xs" : "text-muted hover:text-ink"
          }`}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}

function Plot({
  points,
  layers,
  active,
  onActive,
}: {
  points: NetWorthHistoryPoint[];
  layers: Layer[];
  active: number | null;
  onActive: Dispatch<SetStateAction<number | null>>;
}) {
  const { ref, width } = useElementSize<HTMLDivElement>();
  const [dragging, setDragging] = useState(false);
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return null;

  const height = width < 640 ? 200 : 260;
  const low = Math.min(0, ...layers.flatMap((layer) => layer.below.low));
  const high = Math.max(0, ...layers.flatMap((layer) => layer.above.high));
  const ticks = amountTicks(low, high, height < 240 ? 4 : 5);
  const bottomValue = ticks[0] ?? low;
  const topValue = ticks.at(-1) ?? high;
  const tickLabels = ticks.map((tick) => formatAxisYen(tick));
  const left = Math.max(...tickLabels.map((label) => widthOf(label, TICK_FONT))) + 8;
  const plotWidth = Math.max(width - left - RIGHT, 1);
  const plotBottom = height - AXIS;
  const start = dayOf(first.date);
  const days = dayOf(last.date) - start || 1;
  const xOf = (date: (typeof points)[number]["date"]) =>
    left + ((dayOf(date) - start) / days) * plotWidth;
  const yOf = (amount: number) =>
    TOP + ((topValue - amount) / (topValue - bottomValue)) * (plotBottom - TOP);
  const xs = points.map((point) => xOf(point.date));
  const dates = timeTicks(first.date, last.date, Math.floor(plotWidth / TICK_SPACING));

  const indexAt = (event: PointerEvent<HTMLDivElement>) =>
    pointAt(xs, event.clientX - event.currentTarget.getBoundingClientRect().left);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    onActive(indexAt(event));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging || event.pointerType === "mouse") onActive(indexAt(event));
  };
  const onPointerEnd = () => setDragging(false);

  const shownIndex = active ?? points.length - 1;
  const shown = points[shownIndex] ?? last;
  // The hidden range input carries the keyboard and screen readers. A
  // pointer drives the chart itself. The point picked stays until a mouse
  // leaves the chart or Escape clears it. Leaving focus keeps it, since a
  // press on the chart moves focus away from the input too.
  return (
    <div
      ref={ref}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") onActive(null);
      }}
      className="relative cursor-crosshair touch-pan-y rounded-md outline-offset-4 outline-accent select-none has-[input:focus-visible]:outline-2"
      style={{ height }}
    >
      <input
        type="range"
        min={0}
        max={points.length - 1}
        value={shownIndex}
        aria-label="資産推移の日付"
        aria-valuetext={`${formatDate(shown.date)} 合計 ${formatYen(shown.total)}`}
        onChange={(event) => onActive(Number(event.target.value))}
        onFocus={() => onActive((at) => at ?? points.length - 1)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onActive(null);
        }}
        className="sr-only"
      />
      {width > 0 && (
        <svg width={width} height={height} aria-hidden className="block overflow-visible">
          {ticks.map((tick, index) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width - RIGHT}
                y1={yOf(tick)}
                y2={yOf(tick)}
                className="stroke-border"
              />
              <text
                x={left - 8}
                y={yOf(tick)}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize={TICK_FONT}
                className="num fill-muted"
              >
                {tickLabels[index]}
              </text>
            </g>
          ))}
          {layers.flatMap((layer) =>
            [layer.above, layer.below]
              .filter((part) => part.low.some((edge, index) => edge !== part.high[index]))
              .map((part) => (
                <path
                  key={`${layer.label} ${part === layer.above ? "above" : "below"}`}
                  d={areaOf(part, xs, yOf)}
                  strokeWidth={1}
                  strokeLinejoin="round"
                  className={`${layer.series.fill} stroke-surface`}
                />
              )),
          )}
          {low < 0 && (
            <line x1={left} x2={width - RIGHT} y1={yOf(0)} y2={yOf(0)} className="stroke-ink/50" />
          )}
          {dates.map((tick) => (
            <text
              key={tick.date}
              x={Math.min(
                Math.max(xOf(tick.date), left + widthOf(tick.label, TICK_FONT) / 2),
                width - RIGHT - widthOf(tick.label, TICK_FONT) / 2,
              )}
              y={height - 6}
              textAnchor="middle"
              fontSize={TICK_FONT}
              className="num fill-muted"
            >
              {tick.label}
            </text>
          ))}
          {active !== null && (
            <Scrubber
              x={xs[active] ?? left}
              top={TOP}
              bottom={plotBottom}
              marks={layers.flatMap((layer) => [
                ...((layer.plus[active] ?? 0) > 0
                  ? [{ key: `${layer.label} above`, layer, y: yOf(layer.above.high[active] ?? 0) }]
                  : []),
                ...((layer.minus[active] ?? 0) < 0
                  ? [{ key: `${layer.label} below`, layer, y: yOf(layer.below.low[active] ?? 0) }]
                  : []),
              ])}
            />
          )}
        </svg>
      )}
    </div>
  );
}

function Scrubber({
  x,
  top,
  bottom,
  marks,
}: {
  x: number;
  top: number;
  bottom: number;
  marks: { key: string; layer: Layer; y: number }[];
}) {
  return (
    <g className="pointer-events-none">
      <line x1={x} x2={x} y1={top} y2={bottom} strokeWidth={1} className="stroke-ink" />
      {marks.map(({ key, layer, y }) => (
        <circle
          key={key}
          cx={x}
          cy={y}
          r={4}
          strokeWidth={2}
          className={`${layer.series.fill} stroke-surface`}
        />
      ))}
    </g>
  );
}

// The span's top edge left to right, then its bottom edge back.
function areaOf(span: Span, xs: number[], yOf: (amount: number) => number): string {
  const top = xs.map((x, index) => `${x},${yOf(span.high[index] ?? 0)}`);
  const bottom = xs.map((x, index) => `${x},${yOf(span.low[index] ?? 0)}`).toReversed();
  return `M${top.join("L")}L${bottom.join("L")}Z`;
}
