import type { CashflowMonth, YearMonth } from "@asset-dashboard/db/types";
import { useElementSize } from "@mantine/hooks";
import { CalendarDays, Inbox, List } from "lucide-react";
import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import {
  adjacentMonth,
  barPath,
  columnAt,
  layoutTrend,
  TICK_FONT,
  TREND_RANGES,
  type TrendColumn,
  type TrendLayout,
  type TrendRange,
} from "../cashflow-trend.ts";
import { formatMonth } from "../dates.ts";
import { formatPercent, formatYen, savingsRate, toneClass, toneOf } from "../money.ts";
import { transactionsHref } from "../transaction-view.ts";
import { Amount, CardTitle, InfoButton, Link, Notice, RangeSwitch } from "../ui.tsx";

// Income rises from zero and expense hangs from it, with the net joining the
// months. The readout shows the month a mouse is over, or else the selected
// one. A click, a tap or the arrow keys select a month for the whole page.
export function CashflowChart({
  points,
  selected,
  current,
  onSelect,
  range,
  onRange,
}: {
  points: CashflowMonth[];
  selected: YearMonth;
  current: YearMonth;
  onSelect: (month: YearMonth) => void;
  range: TrendRange;
  onRange: (range: TrendRange) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const selectedIndex = points.findIndex((point) => point.month === selected);
  const shown = points[hover ?? selectedIndex] ?? points.at(-1);
  const empty = points.every((point) => point.income === 0 && point.expense === 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <CardTitle>月別収支推移</CardTitle>
          <InfoButton label="集計の対象">口座間の振替は含みません。今月は集計中です</InfoButton>
        </div>
        <RangeSwitch
          options={TREND_RANGES}
          value={range}
          onChange={(key) => {
            setHover(null);
            onRange(key);
          }}
        />
      </div>
      {shown && <Readout point={shown} inProgress={shown.month === current} />}
      {empty ? (
        <Notice icon={Inbox}>この期間の取引はありません</Notice>
      ) : (
        <Plot
          points={points}
          selectedIndex={selectedIndex}
          hover={hover}
          current={current}
          onHover={setHover}
          onSelect={(index) => {
            const point = points[index];
            if (point) onSelect(point.month);
          }}
          onStep={(delta) => onSelect(adjacentMonth(selected, delta, current))}
        />
      )}
      <Legend inProgress={points.some((point) => point.month === current)} />
    </div>
  );
}

function Readout({ point, inProgress }: { point: CashflowMonth; inProgress: boolean }) {
  const rate = savingsRate(point.income, point.net);
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5 text-xs text-muted">
        <CalendarDays size={14} strokeWidth={1.75} aria-hidden />
        <span className="num">{formatMonth(point.month, true)}</span>
        {inProgress && (
          <span className="rounded-full bg-bg px-2 py-0.5 text-[11px] text-muted">集計中</span>
        )}
        <Link
          href={transactionsHref({ kind: "month", month: point.month })}
          label={`${formatMonth(point.month, true)}の明細`}
          className="-my-2 ml-auto flex h-8 items-center gap-1 rounded-lg px-2 text-accent hover:bg-bg"
        >
          <List size={14} strokeWidth={1.75} aria-hidden />
          明細
        </Link>
      </span>
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Figure label="収入">
          <Amount value={point.income} />
        </Figure>
        <Figure label="支出">
          <Amount value={point.expense} />
        </Figure>
        <Figure label="収支">
          <Amount value={point.net} sign="always" tone={toneOf(point.net, "outcome")} />
        </Figure>
        <Figure label="貯蓄率">
          {rate === null ? (
            <span className="text-muted">—</span>
          ) : (
            <span className={`num ${toneClass[toneOf(rate, "outcome")]}`}>
              {formatPercent(rate, "negative", 0)}
            </span>
          )}
        </Figure>
      </dl>
    </div>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="m-0 text-[17px] font-semibold">{children}</dd>
    </div>
  );
}

function Legend({ inProgress }: { inProgress: boolean }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted">
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-2.5 rounded-[3px] bg-series-2" />
        収入
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden className="size-2.5 rounded-[3px] bg-debt-2" />
        支出
      </li>
      <li className="flex items-center gap-1.5">
        <svg aria-hidden width={16} height={10} className="overflow-visible">
          <line x1={0} x2={16} y1={5} y2={5} strokeWidth={2} className="stroke-ink" />
          <circle cx={8} cy={5} r={3} className="fill-ink" />
        </svg>
        収支
      </li>
      {inProgress && (
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-series-2/45" />
          集計中の今月
        </li>
      )}
    </ul>
  );
}

function Plot({
  points,
  selectedIndex,
  hover,
  current,
  onHover,
  onSelect,
  onStep,
}: {
  points: CashflowMonth[];
  selectedIndex: number;
  hover: number | null;
  current: YearMonth;
  onHover: (index: number | null) => void;
  onSelect: (index: number) => void;
  onStep: (delta: -1 | 1) => void;
}) {
  const { ref, width } = useElementSize<HTMLDivElement>();
  const height = width < 640 ? 200 : 240;
  const layout = width > 0 ? layoutTrend(points, width, height) : null;
  const pressed = useRef(false);
  const indexAt = (event: PointerEvent<HTMLDivElement>) =>
    layout === null
      ? null
      : columnAt(layout, event.clientX - event.currentTarget.getBoundingClientRect().left);
  const focused = selectedIndex === -1 ? points.length - 1 : selectedIndex;
  const focusedPoint = points[focused];

  // The hidden range input carries the keyboard and screen readers: the
  // arrow keys select the month before or after, past the chart's edge too.
  // A press of the primary button or a tap, from start to end on the plot,
  // selects the month under it. A right click, or a drag from outside the
  // plot, does not.
  return (
    <div
      ref={ref}
      onPointerDown={(event) => {
        pressed.current = event.isPrimary && event.button === 0;
      }}
      onPointerUp={(event) => {
        if (!pressed.current) return;
        pressed.current = false;
        const index = indexAt(event);
        if (index !== null) onSelect(index);
      }}
      onPointerCancel={() => {
        pressed.current = false;
      }}
      onPointerMove={(event) => {
        if (event.pointerType === "mouse") onHover(indexAt(event));
      }}
      onPointerLeave={() => {
        pressed.current = false;
        onHover(null);
      }}
      className="relative cursor-pointer touch-pan-y rounded-md outline-offset-4 outline-accent select-none has-[input:focus-visible]:outline-2"
      style={{ height }}
    >
      {focusedPoint && (
        <input
          type="range"
          min={0}
          max={points.length - 1}
          value={focused}
          aria-label="月別収支推移の月"
          aria-valuetext={describe(focusedPoint)}
          onChange={(event) => {
            onHover(null);
            onSelect(Number(event.target.value));
          }}
          onKeyDown={(event) => {
            const delta = STEP_KEYS[event.key];
            if (delta === undefined) return;
            event.preventDefault();
            onHover(null);
            onStep(delta);
          }}
          className="sr-only"
        />
      )}
      {layout && (
        <svg width={width} height={height} aria-hidden className="block overflow-visible">
          {selectedIndex !== -1 && (
            <Band layout={layout} index={selectedIndex} className="fill-track" />
          )}
          {hover !== null && hover !== selectedIndex && (
            <Band layout={layout} index={hover} className="fill-bg" />
          )}
          {layout.yTicks.map((tick) => (
            <g key={tick.label}>
              <line
                x1={layout.left}
                x2={layout.right}
                y1={tick.y}
                y2={tick.y}
                className="stroke-border"
              />
              <text
                x={layout.left - 8}
                y={tick.y}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize={TICK_FONT}
                className="num fill-muted"
              >
                {tick.label}
              </text>
            </g>
          ))}
          {layout.columns.map((column) => (
            <Bars
              key={column.month}
              column={column}
              width={layout.barWidth}
              inProgress={column.month === current}
            />
          ))}
          <line
            x1={layout.left}
            x2={layout.right}
            y1={layout.zeroY}
            y2={layout.zeroY}
            className="stroke-ink/50"
          />
          <NetLine layout={layout} current={current} selectedIndex={selectedIndex} />
          {layout.xLabels.map((label) => (
            <text
              key={label.month}
              x={label.x}
              y={height - 6}
              textAnchor="middle"
              fontSize={TICK_FONT}
              className="num fill-muted"
            >
              {label.label}
            </text>
          ))}
        </svg>
      )}
    </div>
  );
}

const STEP_KEYS: Partial<Record<string, -1 | 1>> = {
  ArrowLeft: -1,
  ArrowDown: -1,
  ArrowRight: 1,
  ArrowUp: 1,
};

function Band({
  layout,
  index,
  className,
}: {
  layout: TrendLayout;
  index: number;
  className: string;
}) {
  const column = layout.columns[index];
  if (!column) return null;
  return (
    <rect
      x={column.x + 1}
      y={layout.top - 4}
      width={Math.max(layout.columnWidth - 2, 1)}
      height={layout.bottom - layout.top + 8}
      rx={4}
      className={className}
    />
  );
}

function Bars({
  column,
  width,
  inProgress,
}: {
  column: TrendColumn;
  width: number;
  inProgress: boolean;
}) {
  const opacity = inProgress ? 0.45 : 1;
  return (
    <g opacity={opacity}>
      {column.income.height > 0 && (
        <path d={barPath(column.center, width, column.income, true)} className="fill-series-2" />
      )}
      {column.expense.height > 0 && (
        <path d={barPath(column.center, width, column.expense, false)} className="fill-debt-2" />
      )}
    </g>
  );
}

// The net joins the months, its dot red when spending outran income. The
// segment into the month still in progress is faint, as its bars are.
function NetLine({
  layout,
  current,
  selectedIndex,
}: {
  layout: TrendLayout;
  current: YearMonth;
  selectedIndex: number;
}) {
  const { columns } = layout;
  const last = columns.at(-1);
  const open = last?.month === current;
  const settled = open ? columns.slice(0, -1) : columns;
  return (
    <g className="pointer-events-none">
      {settled.length > 1 && (
        <path
          d={netPath(settled)}
          fill="none"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
          className="stroke-ink"
        />
      )}
      {open && settled.length > 0 && last && (
        <path
          d={netPath([...settled.slice(-1), last])}
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          opacity={0.35}
          className="stroke-ink"
        />
      )}
      {columns.map((column, index) =>
        layout.showDots || index === selectedIndex ? (
          <circle
            key={column.month}
            cx={column.center}
            cy={column.netY}
            r={4}
            strokeWidth={2}
            opacity={column.month === current ? 0.6 : 1}
            className={`stroke-surface ${column.netY > layout.zeroY ? "fill-loss" : "fill-ink"}`}
          />
        ) : null,
      )}
    </g>
  );
}

function netPath(columns: TrendColumn[]) {
  return columns
    .map((column, index) => `${index === 0 ? "M" : "L"}${column.center},${column.netY}`)
    .join("");
}

function describe(point: CashflowMonth) {
  const rate = savingsRate(point.income, point.net);
  return [
    formatMonth(point.month, true),
    `収入 ${formatYen(point.income)}`,
    `支出 ${formatYen(point.expense)}`,
    `収支 ${formatYen(point.net, "always")}`,
    ...(rate === null ? [] : [`貯蓄率 ${formatPercent(rate, "negative", 0)}`]),
  ].join(" ");
}
