import {
  isoDateSchema,
  yearMonthSchema,
  type IsoDate,
  type NetWorthHistoryPoint,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import { OTHER, positiveSlices, type Series } from "./allocation.ts";
import { formatAxisMonth, shiftMonth } from "./dates.ts";

export const RANGES = [
  { key: "1y", label: "1年", months: 12 },
  { key: "5y", label: "5年", months: 60 },
  { key: "all", label: "全期間", months: null },
] as const;

export type RangeKey = (typeof RANGES)[number]["key"];

// Where a range starts in the points: the first month at most `months`
// before the latest one.
function startOf(points: NetWorthHistoryPoint[], key: RangeKey): number {
  const months = RANGES.find((range) => range.key === key)?.months ?? null;
  const last = points.at(-1);
  if (months === null || !last) return 0;
  const from = shiftMonth(last.month, -months);
  const start = points.findIndex((point) => point.month >= from);
  return start === -1 ? points.length : start;
}

// The ranges worth offering. 全期間 always, and a shorter one only when it
// leaves some months out and still has two points to draw a line between.
export function rangesFor(points: NetWorthHistoryPoint[]): RangeKey[] {
  return RANGES.filter(({ key }) => {
    const start = startOf(points, key);
    return key === "all" || (start > 0 && points.length - start >= 2);
  }).map(({ key }) => key);
}

export function defaultRange(ranges: RangeKey[]): RangeKey {
  return ranges.includes("5y") ? "5y" : "all";
}

// One band of the stack: a category, or several folded into その他. At each
// point, plus sums its members above zero and minus those below, so a
// member below zero never cancels out one above. The band's amount is
// plus + minus.
export type Band = { label: string; series: Series; plus: number[]; minus: number[] };

// Where a band sits on the stack at each point, from low to high.
export type Span = { low: number[]; high: number[] };

// A band placed on the stack. Its plus rests on the bands before it, and its
// minus hangs under them, so nothing below zero cancels out part of another
// band.
export type Layer = Band & { above: Span; below: Span };

export type History = { points: NetWorthHistoryPoint[]; layers: Layer[] };

// その他 when the balance sheet has none, for what the history holds beyond
// it, in a color no named band has.
const HISTORY_ONLY: Series = { fill: "fill-muted/40", swatch: "bg-muted/40", ink: "fill-ink" };

// The stack for one range, from the bottom up. The named bands and their
// colors are the balance sheet's for the latest point, so a category reads
// the same on both and keeps its color whatever the range. Every other
// category, below zero or gone today, goes into その他. A band that is 0
// throughout the range drops out.
export function historyIn(points: NetWorthHistoryPoint[], key: RangeKey): History {
  const start = startOf(points, key);
  const layers = stack(
    toBands(points)
      .map((band) => ({ ...band, plus: band.plus.slice(start), minus: band.minus.slice(start) }))
      .filter((band) => [...band.plus, ...band.minus].some((amount) => amount !== 0)),
  );
  return { points: points.slice(start), layers };
}

function toBands(points: NetWorthHistoryPoint[]): Band[] {
  const slices = positiveSlices(points.at(-1)?.byCategory ?? []);
  const named = new Set(slices.map((slice) => slice.label).filter((label) => label !== OTHER));
  const bands = slices.some((slice) => slice.label === OTHER)
    ? slices
    : [...slices, { label: OTHER, series: HISTORY_ONLY }];
  return bands.map(({ label, series }) => {
    const members = points.map((point) =>
      point.byCategory
        .filter((row) => (named.has(row.category) ? row.category : OTHER) === label)
        .map((row) => row.amount),
    );
    return {
      label,
      series,
      plus: members.map((amounts) => sumOf(amounts.filter((amount) => amount > 0))),
      minus: members.map((amounts) => sumOf(amounts.filter((amount) => amount < 0))),
    };
  });
}

function sumOf(amounts: number[]) {
  return amounts.reduce((sum, amount) => sum + amount, 0);
}

function stack(bands: Band[]): Layer[] {
  const tops: number[] = [];
  const bottoms: number[] = [];
  return bands.map((band) => {
    const above: Span = { low: [], high: [] };
    const below: Span = { low: [], high: [] };
    band.plus.forEach((plus, index) => {
      const top = tops[index] ?? 0;
      const bottom = bottoms[index] ?? 0;
      tops[index] = top + plus;
      bottoms[index] = bottom + (band.minus[index] ?? 0);
      above.low.push(top);
      above.high.push(tops[index]);
      below.low.push(bottoms[index]);
      below.high.push(bottom);
    });
    return { ...band, above, below };
  });
}

// Round steps of 1, 2 or 5 that cover min to max in about `count` steps,
// zero among them.
export function amountTicks(min: number, max: number, count: number): number[] {
  const top = max === min ? min + 1 : max;
  const raw = (top - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(magnitude * ([1, 2, 5].find((n) => raw <= n * magnitude) ?? 10), 1);
  const first = Math.floor(min / step);
  const last = Math.ceil(top / step);
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}

const MINUS = "−";
const plain = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 1 });

// An axis amount in 万 and 億: 15,000,000 reads "1,500万", 120,000,000
// "1.2億".
export function formatAxisYen(amount: number): string {
  const size = Math.abs(amount);
  const sign = amount < 0 ? MINUS : "";
  if (size >= 1e8) return `${sign}${plain.format(size / 1e8)}億`;
  if (size >= 1e4) return `${sign}${plain.format(size / 1e4)}万`;
  return `${sign}${plain.format(size)}`;
}

export type Tick = { date: IsoDate; label: string };

const MONTH_STEPS = [1, 2, 3, 6, 12, 24, 60, 120];

// The first days of months between from and to, at the smallest step in
// months that keeps them to `count`. A step of a year or more lands on
// January and reads as the year.
export function timeTicks(from: IsoDate, to: IsoDate, count: number): Tick[] {
  const first = monthIndex(from);
  const last = monthIndex(to);
  const ticksAt = (step: number) => {
    const ticks: Tick[] = [];
    for (let index = Math.ceil(first / step) * step; index <= last; index += step) {
      const year = String(Math.floor(index / 12));
      const month = v.parse(
        yearMonthSchema,
        `${year}-${String((index % 12) + 1).padStart(2, "0")}`,
      );
      const date = v.parse(isoDateSchema, `${month}-01`);
      if (date < from || date > to) continue;
      ticks.push({ date, label: step >= 12 ? year : formatAxisMonth(month) });
    }
    return ticks;
  };
  for (const step of MONTH_STEPS) {
    const ticks = ticksAt(step);
    if (ticks.length <= Math.max(count, 1)) return ticks;
  }
  return ticksAt(MONTH_STEPS.at(-1) ?? 120);
}

function monthIndex(date: IsoDate): number {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

export function dayOf(date: IsoDate): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

// The least room each point gets under a pointer, in pixels.
const POINTER_STEP = 1;

// The index of the point a pointer at `x` is on, from where the points are
// drawn, left to right. Points drawn closer than a pixel apart, such as
// today's next to the last month end, would leave one out of reach, so
// each gap counts as at least a pixel and the whole scales back to the
// drawn span.
export function pointAt(xs: number[], x: number): number {
  const first = xs[0] ?? 0;
  const gaps = xs.slice(1).map((next, index) => Math.max(next - (xs[index] ?? 0), POINTER_STEP));
  const room = gaps.reduce((sum, gap) => sum + gap, 0);
  const scale = ((xs.at(-1) ?? first) - first) / room;
  let at = first;
  const spread = [first, ...gaps.map((gap) => (at += gap * scale))];
  let best = 0;
  spread.forEach((candidate, index) => {
    if (Math.abs(candidate - x) < Math.abs((spread[best] ?? 0) - x)) best = index;
  });
  return best;
}
