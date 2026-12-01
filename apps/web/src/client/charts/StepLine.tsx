import type { IsoDate } from "@asset-dashboard/db/types";
import { daysBetween, formatDay } from "../dates.ts";

const W = 1100;
const TOP = 10;
const BOTTOM = 210;

type Step = { x0: number; x1: number; balance: number };

// The balance from `start` through `end` as a step line: flat between
// events, a vertical jump on each event's day. Where it sits below `floor`
// the line turns vermilion and the span under the floor line is tinted.
export function StepLine({
  start,
  end,
  startBalance,
  events,
  floor,
  marker,
  label,
}: {
  start: IsoDate;
  end: IsoDate;
  startBalance: number;
  events: { date: IsoDate; balanceAfter: number }[];
  floor: number;
  marker: IsoDate | null;
  label: string;
}) {
  const slots = daysBetween(start, end) + 1;
  const xOf = (date: IsoDate) => (daysBetween(start, date) / slots) * W;

  const steps: Step[] = [];
  let x = 0;
  let balance = startBalance;
  for (const event of events) {
    const eventX = xOf(event.date);
    steps.push({ x0: x, x1: eventX, balance });
    x = eventX;
    balance = event.balanceAfter;
  }
  steps.push({ x0: x, x1: W, balance });

  const balances = steps.map((step) => step.balance);
  const low = Math.min(0, floor, ...balances);
  const high = Math.max(floor, ...balances) * 1.1 || 1;
  const yOf = (value: number) => BOTTOM - ((value - low) / (high - low)) * (BOTTOM - TOP);

  const line = steps.flatMap((step) => [
    `${step.x0},${yOf(step.balance)}`,
    `${step.x1},${yOf(step.balance)}`,
  ]);
  const below = steps.filter((step) => step.balance < floor && step.x1 > step.x0);
  const markerAt =
    marker === null ? null : { left: (xOf(marker) / W) * 100, text: formatDay(marker) };

  return (
    <div className="flex flex-col gap-1.5">
      <svg
        viewBox={`0 0 ${W} 220`}
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
        className="block h-[120px] w-full md:h-[170px]"
      >
        <line
          x1={0}
          x2={W}
          y1={yOf(low)}
          y2={yOf(low)}
          vectorEffect="non-scaling-stroke"
          className="stroke-border"
        />
        {below.map((step) => (
          <rect
            key={step.x0}
            x={step.x0}
            width={step.x1 - step.x0}
            y={yOf(floor)}
            height={yOf(low) - yOf(floor)}
            className="fill-loss/8"
          />
        ))}
        {floor > 0 && (
          <line
            x1={0}
            x2={W}
            y1={yOf(floor)}
            y2={yOf(floor)}
            strokeWidth={1.5}
            strokeDasharray="6 5"
            vectorEffect="non-scaling-stroke"
            className="stroke-loss"
          />
        )}
        <polyline
          points={line.join(" ")}
          fill="none"
          strokeWidth={2.5}
          vectorEffect="non-scaling-stroke"
          className="stroke-accent"
        />
        {below.map((step) => (
          <line
            key={step.x0}
            x1={step.x0}
            x2={step.x1}
            y1={yOf(step.balance)}
            y2={yOf(step.balance)}
            strokeWidth={2.5}
            vectorEffect="non-scaling-stroke"
            className="stroke-loss"
          />
        ))}
      </svg>
      <div aria-hidden className="num relative h-4 text-[11px] text-muted">
        <span className="absolute left-0">{formatDay(start)}</span>
        {markerAt !== null && markerAt.left > 10 && markerAt.left < 88 && (
          <span className="absolute -translate-x-1/2" style={{ left: `${markerAt.left}%` }}>
            {markerAt.text}
          </span>
        )}
        <span className="absolute right-0">{formatDay(end)}</span>
      </div>
    </div>
  );
}
