import type { CashEvent } from "@asset-dashboard/db/domain/cash-flow";
import { useElementSize } from "@mantine/hooks";
import { useState, type PointerEvent } from "react";
import { dayAt, restingMarks, type CashDay } from "../cash-chart.ts";
import { eventKeys } from "../cash-scope.ts";
import { formatDay, formatDayWithWeekday } from "../dates.ts";
import { balanceTone, formatYen, toneOf } from "../money.ts";
import { Amount, Hint } from "../ui.tsx";

export const cashReadoutHeight = "min-h-20 sm:min-h-15";

const TOP = 10;
const BOTTOM = 6;

// A readout lists this many flows of a day; a day with more lists one
// fewer and folds the rest behind a button.
const FLOW_LINES = 3;

// The balance day by day as a step line, the floor dashed under it. A day
// that pays out before money comes in drops to its low at the start of its
// slot and climbs to its close at the middle. The readout above names a day,
// its low, its close when that differs, and each of its flows: the lowest
// day at rest, the day under a mouse, or the day a click, a tap, a drag or
// the arrow keys picked.
//
// Mount it with a key per scope, so a picked day never carries over to
// another scope's days.
export function CashChart({
  days,
  floor,
  label,
}: {
  days: CashDay[];
  floor: number;
  label: string;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const marks = restingMarks(days, floor);
  const chosen = hovered ?? picked;
  const shown = Math.min(chosen ?? marks.low, days.length - 1);
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return null;
  const breach = marks.breach === null ? null : days[marks.breach];

  return (
    <div className="flex flex-col gap-1.5">
      <div className={`grid ${cashReadoutHeight}`}>
        {days.map((day, index) => (
          <Readout
            key={day.date}
            day={day}
            floor={floor}
            resting={chosen === null}
            shown={index === shown}
          />
        ))}
      </div>
      <Plot
        days={days}
        floor={floor}
        marks={marks}
        shown={shown}
        chosen={chosen !== null}
        onPick={setPicked}
        onHover={setHovered}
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

// Every day's readout sits in one grid cell, the shown one visible, so the
// cell is as tall as the tallest day's and the plot under it never moves
// while a finger scrubs. The cell holds three lines at least, as many as
// a day lists flows, so a skeleton of that height fits most forecasts.
function Readout({
  day,
  floor,
  resting,
  shown,
}: {
  day: CashDay;
  floor: number;
  resting: boolean;
  shown: boolean;
}) {
  const folded = day.flows.length > FLOW_LINES;
  const listed = folded ? day.flows.slice(0, FLOW_LINES - 1) : day.flows;
  return (
    <div
      className={`col-start-1 row-start-1 flex min-w-0 items-end justify-between gap-4 ${shown ? "" : "invisible"}`}
    >
      <div aria-hidden className="flex shrink-0 flex-col">
        <span className="num text-[11px] whitespace-nowrap text-muted">
          {formatDayWithWeekday(day.date)}
          {shown && resting && <span className="pl-1.5">最低</span>}
        </span>
        <Amount
          value={day.low}
          tone={balanceTone(day.low, floor)}
          className="text-[15px] leading-5 font-semibold"
        />
        {day.low !== day.balance && (
          <span className="text-[11px] whitespace-nowrap text-muted">
            日末 <Amount value={day.balance} tone={balanceTone(day.balance, floor)} />
          </span>
        )}
      </div>
      <div className="flex max-w-72 min-w-0 flex-1 flex-col items-stretch text-xs">
        {day.flows.length === 0 ? (
          <span aria-hidden className="self-end text-muted">
            予定なし
          </span>
        ) : (
          <>
            <ul aria-hidden className="m-0 flex list-none flex-col p-0">
              {eventKeys(listed).map(([key, flow]) => (
                <FlowLine key={key} flow={flow} />
              ))}
            </ul>
            {folded && (
              <Hint content={<FlowList day={day} />}>
                <button
                  type="button"
                  aria-label={`${formatDayWithWeekday(day.date)}の${day.flows.length}件の予定をすべて表示`}
                  className="-my-1 cursor-pointer self-end rounded py-1 text-accent underline decoration-border underline-offset-4 hover:decoration-accent"
                >
                  ほか{day.flows.length - listed.length}件
                </button>
              </Hint>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// A flow's name wraps rather than hiding behind an ellipsis.
function FlowLine({ flow }: { flow: CashEvent }) {
  return (
    <li className="flex items-baseline justify-between gap-2 leading-5">
      <span className="min-w-0 text-muted wrap-anywhere">{flow.description}</span>
      <Amount value={flow.amount} sign="always" tone={toneOf(flow.amount, "direction")} />
    </li>
  );
}

function FlowList({ day }: { day: CashDay }) {
  return (
    <ul className="m-0 flex min-w-48 list-none flex-col gap-0.5 p-0">
      {eventKeys(day.flows).map(([key, flow]) => (
        <li key={key} className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 wrap-anywhere">{flow.description}</span>
          <span className="num whitespace-nowrap">{formatYen(flow.amount, "always")}</span>
        </li>
      ))}
    </ul>
  );
}

// What the slider says of a day: its balance, or its low and close when the
// day dips between them, then each flow.
function dayText(day: CashDay): string {
  const balance =
    day.low === day.balance
      ? `残高 ${formatYen(day.balance)}`
      : `最低 ${formatYen(day.low)}、日末 ${formatYen(day.balance)}`;
  const flows = day.flows.map(
    (flow) => `、${flow.description} ${formatYen(flow.amount, "always")}`,
  );
  return `${formatDayWithWeekday(day.date)} ${balance}${flows.join("")}`;
}

function Plot({
  days,
  floor,
  marks,
  shown,
  chosen,
  onPick,
  onHover,
  label,
}: {
  days: CashDay[];
  floor: number;
  marks: { low: number; breach: number | null };
  shown: number;
  chosen: boolean;
  onPick: (index: number | null) => void;
  onHover: (index: number | null) => void;
  label: string;
}) {
  const { ref, width, height } = useElementSize<HTMLDivElement>();
  const [dragging, setDragging] = useState(false);
  const count = days.length;
  const low = Math.min(0, floor, ...days.map((day) => day.low));
  const high = Math.max(floor, ...days.map((day) => day.balance)) * 1.1 || 1;
  const bottom = height - BOTTOM;
  const slot = width / count;
  const xOf = (index: number) => index * slot;
  const center = (index: number) => xOf(index) + slot / 2;
  const yOf = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - TOP);

  const line = days.flatMap((day, index) => [
    `${xOf(index)},${yOf(day.low)}`,
    `${center(index)},${yOf(day.low)}`,
    `${center(index)},${yOf(day.balance)}`,
    `${xOf(index + 1)},${yOf(day.balance)}`,
  ]);
  // The stretches below the floor: a day's first half at its low, its
  // second half at its close.
  const below = days.flatMap((day, index) => [
    ...(day.low < floor ? [{ key: `${index}-low`, x: xOf(index), value: day.low }] : []),
    ...(day.balance < floor
      ? [{ key: `${index}-close`, x: center(index), value: day.balance }]
      : []),
  ]);

  const indexAt = (event: PointerEvent<HTMLDivElement>) =>
    dayAt(event.clientX - event.currentTarget.getBoundingClientRect().left, width, count);
  const shownDay = days[shown];
  const lowDay = days[marks.low];

  return (
    <div
      ref={ref}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
        onPick(indexAt(event));
      }}
      onPointerMove={(event) => {
        if (dragging) onPick(indexAt(event));
        else if (event.pointerType === "mouse") onHover(indexAt(event));
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") onHover(null);
      }}
      className="relative h-[140px] cursor-crosshair touch-pan-y rounded-md outline-offset-4 outline-accent select-none has-[input:focus-visible]:outline-2 md:h-[180px]"
    >
      <input
        type="range"
        min={0}
        max={count - 1}
        value={shown}
        aria-label={label}
        aria-valuetext={shownDay ? dayText(shownDay) : undefined}
        onChange={(event) => onPick(Number(event.target.value))}
        onKeyDown={(event) => {
          if (event.key === "Escape") onPick(null);
        }}
        className="sr-only"
      />
      {width > 0 && height > 0 && (
        <svg width={width} height={height} aria-hidden className="block overflow-visible">
          <line x1={0} x2={width} y1={yOf(low)} y2={yOf(low)} className="stroke-border" />
          {below.map((part) => (
            <rect
              key={part.key}
              x={part.x}
              width={slot / 2 + 0.5}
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
          {below.map((part) => (
            <line
              key={part.key}
              x1={part.x}
              x2={part.x + slot / 2}
              y1={yOf(part.value)}
              y2={yOf(part.value)}
              strokeWidth={2}
              className="stroke-loss"
            />
          ))}
          {chosen && shownDay && (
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
              cy={yOf(lowDay.low)}
              r={chosen ? 3.5 : 4.5}
              strokeWidth={2}
              className={`stroke-surface ${lowDay.low < floor ? "fill-loss" : "fill-accent"}`}
            />
          )}
          {chosen && shownDay && shown !== marks.low && (
            <circle
              cx={center(shown)}
              cy={yOf(shownDay.low)}
              r={4.5}
              strokeWidth={2}
              className={`stroke-surface ${shownDay.low < floor ? "fill-loss" : "fill-ink"}`}
            />
          )}
        </svg>
      )}
    </div>
  );
}
