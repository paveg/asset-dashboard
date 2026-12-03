import { yearMonthSchema, type CashflowMonth, type YearMonth } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { amountTicks, formatAxisYen } from "./asset-history.ts";
import { widthOf } from "./balance-chart.ts";
import { formatAxisMonth, formatMonth, shiftMonth } from "./dates.ts";

export const TREND_RANGES = [
  { key: "1y", label: "1年", months: 12 },
  { key: "3y", label: "3年", months: 36 },
] as const;

export type TrendRange = (typeof TREND_RANGES)[number]["key"];

export function monthsOf(range: TrendRange): number {
  return TREND_RANGES.find((option) => option.key === range)?.months ?? 12;
}

// The months the chart shows, first through to, and the months to ask the
// API for, from through to. The chart ends at the current month while the
// selected month is within reach, and at the selected month otherwise. The
// request also reaches back to January of the selected month's year, for
// the year to date.
export type TrendSpan = { from: YearMonth; first: YearMonth; to: YearMonth };

export function trendSpan(selected: YearMonth, current: YearMonth, months: number): TrendSpan {
  const reach = shiftMonth(current, -(months - 1));
  const to = selected >= reach && selected <= current ? current : selected;
  const first = shiftMonth(to, -(months - 1));
  const january = januaryOf(selected);
  return { from: january < first ? january : first, first, to };
}

// The month an arrow key moves the selection to: the one before or after,
// past the edge of the chart, which then follows it, but never past the
// current month.
export function adjacentMonth(selected: YearMonth, delta: -1 | 1, current: YearMonth): YearMonth {
  const next = shiftMonth(selected, delta);
  return next > current ? selected : next;
}

function januaryOf(month: YearMonth): YearMonth {
  return v.parse(yearMonthSchema, `${month.slice(0, 4)}-01`);
}

export type YearToDate = {
  first: YearMonth;
  last: YearMonth;
  income: number;
  expense: number;
  net: number;
};

// January through the selected month of its year, or null when the points
// do not hold all of those months.
export function yearToDate(points: CashflowMonth[], selected: YearMonth): YearToDate | null {
  const first = januaryOf(selected);
  const months = points.filter((point) => point.month >= first && point.month <= selected);
  if (months[0]?.month !== first || months.at(-1)?.month !== selected) return null;
  const income = months.reduce((sum, point) => sum + point.income, 0);
  const expense = months.reduce((sum, point) => sum + point.expense, 0);
  return { first, last: selected, income, expense, net: income - expense };
}

export const TICK_FONT = 11;
const TOP = 8;
const RIGHT = 4;
// The x-axis band under the plot, which holds the month labels.
export const AXIS = 22;
const MAX_BAR = 24;
// The least room a month label gets beside its neighbors.
const LABEL_GAP = 8;
const LABEL_STEPS = [1, 2, 3, 6, 12];
// Below this column width the net line drops its dots, which would touch.
const DOT_ROOM = 14;

// A bar from the zero line to its end. y is its top edge.
export type Bar = { y: number; height: number };

export type TrendColumn = {
  month: YearMonth;
  // The column's left edge and width, the whole of its hit area.
  x: number;
  center: number;
  income: Bar;
  expense: Bar;
  netY: number;
};

export type TrendLayout = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  zeroY: number;
  columnWidth: number;
  barWidth: number;
  showDots: boolean;
  yTicks: { y: number; label: string }[];
  xLabels: { month: YearMonth; x: number; label: string }[];
  columns: TrendColumn[];
};

// Where every mark goes in a width × height chart. Income rises from the
// zero line and expense hangs from it, on one scale, so the gap between them
// reads as the net that the line joins.
export function layoutTrend(points: CashflowMonth[], width: number, height: number): TrendLayout {
  const high = Math.max(0, ...points.map((point) => point.income));
  const low = Math.min(0, ...points.map((point) => -point.expense));
  const ticks = amountTicks(low, high, height < 220 ? 4 : 5);
  const bottomValue = ticks[0] ?? low;
  const topValue = ticks.at(-1) ?? high;
  const tickLabels = ticks.map((tick) => formatAxisYen(tick));
  const left = Math.max(...tickLabels.map((label) => widthOf(label, TICK_FONT))) + 8;
  const right = Math.max(width - RIGHT, left + 1);
  const bottom = height - AXIS;
  const yOf = (amount: number) =>
    TOP + ((topValue - amount) / (topValue - bottomValue || 1)) * (bottom - TOP);
  const zeroY = yOf(0);
  const columnWidth = (right - left) / Math.max(points.length, 1);
  const barWidth = Math.min(MAX_BAR, Math.max(columnWidth * 0.6, 2));

  const columns = points.map((point, index) => {
    const x = left + index * columnWidth;
    const incomeY = yOf(point.income);
    return {
      month: point.month,
      x,
      center: x + columnWidth / 2,
      income: { y: incomeY, height: zeroY - incomeY },
      expense: { y: zeroY, height: yOf(-point.expense) - zeroY },
      netY: yOf(point.net),
    };
  });

  return {
    left,
    right,
    top: TOP,
    bottom,
    zeroY,
    columnWidth,
    barWidth,
    showDots: columnWidth >= DOT_ROOM,
    yTicks: ticks.map((tick, index) => ({ y: yOf(tick), label: tickLabels[index] ?? "" })),
    xLabels: monthLabels(columns, columnWidth, width),
    columns,
  };
}

// January carries its year. The step is the smallest of LABEL_STEPS months
// that gives every label room, and it counts from January so the year shows.
function monthLabels(columns: TrendColumn[], columnWidth: number, width: number) {
  const widest = Math.max(...columns.map((column) => widthOf(labelOf(column.month), TICK_FONT)));
  const step =
    LABEL_STEPS.find((months) => months * columnWidth >= widest + LABEL_GAP) ??
    LABEL_STEPS.at(-1) ??
    12;
  return columns
    .filter((column) => (Number(column.month.slice(5, 7)) - 1) % step === 0)
    .map((column) => {
      const label = labelOf(column.month);
      const half = widthOf(label, TICK_FONT) / 2;
      return {
        month: column.month,
        x: Math.min(Math.max(column.center, half), width - half),
        label,
      };
    });
}

function labelOf(month: YearMonth) {
  return month.endsWith("-01") ? formatAxisMonth(month) : formatMonth(month);
}

// The column under a pointer at x.
export function columnAt(layout: TrendLayout, x: number): number {
  const index = Math.floor((x - layout.left) / layout.columnWidth);
  return Math.min(Math.max(index, 0), layout.columns.length - 1);
}

const CORNER = 4;

// A bar `width` wide centered on cx, square on the zero line and rounded at
// its far end, which is above the line for income and below it for expense.
export function barPath(cx: number, width: number, bar: Bar, rising: boolean): string {
  const r = Math.min(CORNER, width / 2, bar.height);
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  if (rising) {
    const base = bar.y + bar.height;
    const end = bar.y;
    return `M${x0},${base}V${end + r}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${end + r}V${base}Z`;
  }
  const base = bar.y;
  const end = bar.y + bar.height;
  return `M${x0},${base}V${end - r}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${end - r}V${base}Z`;
}
