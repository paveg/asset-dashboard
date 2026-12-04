import { useElementSize } from "@mantine/hooks";
import { useState, type PointerEvent } from "react";
import { dayAt, restingMarks, type CashDay } from "../cash-chart.ts";
import { formatDay, formatDayWithWeekday } from "../dates.ts";
import { balanceTone, formatYen, toneOf } from "../money.ts";
import { Amount } from "../ui.tsx";

const TOP = 10;
const BOTTOM = 6;

// The balance day by day as a step line, the floor dashed under it. The
// readout above names a day, its balance and its flows: the lowest day at
// rest, the day under a pointer, a tap, a drag or the arrow keys otherwise.
export function CashChart({
  days,
  floor,
  label,
}: {
  days: CashDay[];
  floor: number;
  label: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const marks = restingMarks(days, floor);
  const index = Math.min(active ?? marks.low, days.length - 1);
  const day = days[index];
  const first = days[0];
  const last = days.at(-1);
  if (!day || !first || !last) return null;
  const breach = marks.breach === null ? null : days[marks.breach];

  return (
    <div className="flex flex-col gap-1.5">
      <Readout day={day} floor={floor} resting={active === null} />
      <Plot
        days={days}
        floor={floor}
        marks={marks}
        active={active}
        onActive={setActive}
        label={label}
      />
      <div aria-hidden className="num relative h-4 text-[11px] text-muted">
        <span className="absolute left-0">{formatDay(first.date)}</span>
        {breach && (
          <span
            className="absolute -translate-x-1/2 text-loss"
            style={{ left: `${clampPercent(((marks.breach ?? 0) + 0.5) / days.length)}%` }}
          >
            {formatDay(breach.date)}
          </span>
        )}
        <span className="absolute right-0">{formatDay(last.date)}</span>
      </div>
    </div>
  );
}

// Keeps a centered date label clear of the two ends.
function clampPercent(share: number): number {
  return Math.min(Math.max(share * 100, 14), 86);
}

function Readout({ day, floor, resting }: { day: CashDay; floor: number; resting: boolean }) {
  const [flow, ...more] = day.flows;
  const tone = balanceTone(day.balance, floor);
  return (
    <div aria-hidden className="flex h-10 min-w-0 items-end justify-between gap-4">
      <div className="flex shrink-0 flex-col">
        <span className="num text-[11px] whitespace-nowrap text-muted">
          {formatDayWithWeekday(day.date)}
          {resting && <span className="pl-1.5">最低</span>}
        </span>
        <Amount value={day.balance} tone={tone} className="text-[15px] leading-5 font-semibold" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-end text-right text-xs">
        {flow ? (
          <>
            <span className="w-full overflow-hidden text-ellipsis whitespace-nowrap text-muted">
              {flow.description}
              {more.length > 0 && ` ほか${more.length}件`}
            </span>
            <Amount
              value={day.flows.reduce((sum, item) => sum + item.amount, 0)}
              sign="always"
              tone={toneOf(flow.amount, "direction")}
              className="leading-5"
            />
          </>
        ) : (
          <span className="text-muted">予定なし</span>
        )}
      </div>
    </div>
  );
}

function Plot({
  days,
  floor,
  marks,
  active,
  onActive,
  label,
}: {
  days: CashDay[];
  floor: number;
  marks: { low: number; breach: number | null };
  active: number | null;
  onActive: (index: number | null) => void;
  label: string;
}) {
  const { ref, width, height } = useElementSize<HTMLDivElement>();
  const [dragging, setDragging] = useState(false);
  const count = days.length;
  const balances = days.map((day) => day.balance);
  const low = Math.min(0, floor, ...balances);
  const high = Math.max(floor, ...balances) * 1.1 || 1;
  const bottom = height - BOTTOM;
  const slot = width / count;
  const xOf = (index: number) => index * slot;
  const yOf = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - TOP);

  const line = days.flatMap((day, index) => [
    `${xOf(index)},${yOf(day.balance)}`,
    `${xOf(index + 1)},${yOf(day.balance)}`,
  ]);
  const below = days.flatMap((day, index) => (day.balance < floor ? [index] : []));

  const indexAt = (event: PointerEvent<HTMLDivElement>) =>
    dayAt(event.clientX - event.currentTarget.getBoundingClientRect().left, width, count);
  const shown = active ?? marks.low;
  const shownDay = days[shown] ?? days[0];
  const lowDay = days[marks.low];
  const center = (index: number) => xOf(index) + slot / 2;

  return (
    <div
      ref={ref}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        onActive(indexAt(event));
      }}
      onPointerMove={(event) => {
        if (dragging || event.pointerType === "mouse") onActive(indexAt(event));
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") onActive(null);
      }}
      className="relative h-[140px] cursor-crosshair touch-pan-y rounded-md outline-offset-4 outline-accent select-none has-[input:focus-visible]:outline-2 md:h-[180px]"
    >
      <input
        type="range"
        min={0}
        max={count - 1}
        value={shown}
        aria-label={label}
        aria-valuetext={
          shownDay
            ? `${formatDayWithWeekday(shownDay.date)} 残高 ${formatYen(shownDay.balance)}${shownDay.flows
                .map((flow) => `、${flow.description} ${formatYen(flow.amount, "always")}`)
                .join("")}`
            : undefined
        }
        onChange={(event) => onActive(Number(event.target.value))}
        onKeyDown={(event) => {
          if (event.key === "Escape") onActive(null);
        }}
        className="sr-only"
      />
      {width > 0 && height > 0 && (
        <svg width={width} height={height} aria-hidden className="block overflow-visible">
          <line x1={0} x2={width} y1={yOf(low)} y2={yOf(low)} className="stroke-border" />
          {below.map((index) => (
            <rect
              key={index}
              x={xOf(index)}
              width={slot + 0.5}
              y={yOf(floor)}
              height={Math.max(yOf(low) - yOf(floor), 0)}
              className="fill-loss/8"
            />
          ))}
          {floor > 0 && (
            <>
              <line
                x1={0}
                x2={width}
                y1={yOf(floor)}
                y2={yOf(floor)}
                strokeWidth={1.5}
                strokeDasharray="6 5"
                className="stroke-loss"
              />
              <text
                x={width}
                y={yOf(floor) - 5}
                textAnchor="end"
                fontSize={11}
                className="fill-loss"
              >
                安全ライン {formatYen(floor)}
              </text>
            </>
          )}
          <polyline
            points={line.join(" ")}
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            className="stroke-accent"
          />
          {below.map((index) => (
            <line
              key={index}
              x1={xOf(index)}
              x2={xOf(index + 1)}
              y1={yOf(days[index]?.balance ?? 0)}
              y2={yOf(days[index]?.balance ?? 0)}
              strokeWidth={2}
              className="stroke-loss"
            />
          ))}
          {active !== null && shownDay && (
            <line
              x1={center(shown)}
              x2={center(shown)}
              y1={TOP}
              y2={bottom}
              strokeWidth={1}
              className="pointer-events-none stroke-ink"
            />
          )}
          {lowDay && (
            <circle
              cx={center(marks.low)}
              cy={yOf(lowDay.balance)}
              r={active === null ? 4.5 : 3.5}
              strokeWidth={2}
              className={`stroke-surface ${lowDay.balance < floor ? "fill-loss" : "fill-accent"}`}
            />
          )}
          {active !== null && shownDay && shown !== marks.low && (
            <circle
              cx={center(shown)}
              cy={yOf(shownDay.balance)}
              r={4.5}
              strokeWidth={2}
              className={`stroke-surface ${shownDay.balance < floor ? "fill-loss" : "fill-ink"}`}
            />
          )}
        </svg>
      )}
    </div>
  );
}
