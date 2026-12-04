import { addDays } from "@asset-dashboard/db/domain/calendar";
import type { CashEvent, ScopeProjection } from "@asset-dashboard/db/domain/cash-flow";
import type { IsoDate } from "@asset-dashboard/db/types";
import { daysBetween } from "./dates.ts";

// One day of the forecast: the lowest balance its flows leave, the balance
// at its close, and the flows on it. The projection applies a day's
// outflows before its inflows, so a day that pays rent and receives a
// salary dips to `low` before it closes higher. The first day's low counts
// the balance it opens with, so a forecast whose low is now rests on it.
export type CashDay = { date: IsoDate; low: number; balance: number; flows: CashEvent[] };

// Every day from the projection's first through `end`, so a scrubber can
// stop on any of them. A flow dated before the first day lands on it, one
// after `end` is left out.
export function cashDays(projection: ScopeProjection, end: IsoDate): CashDay[] {
  const start = projection.effectiveFrom;
  const count = Math.max(daysBetween(start, end), 0) + 1;
  const days: CashDay[] = [];
  let balance: number = projection.startBalance;
  const pending = [...projection.events];
  for (let index = 0; index < count; index++) {
    const date = addDays(start, index);
    const flows: CashEvent[] = [];
    let low = index === 0 ? balance : Number.POSITIVE_INFINITY;
    for (let event = pending[0]; event !== undefined && event.date <= date; event = pending[0]) {
      flows.push(event);
      balance = event.balanceAfter;
      low = Math.min(low, balance);
      pending.shift();
    }
    days.push({ date, low: Math.min(low, balance), balance, flows });
  }
  return days;
}

// The day a chart at rest points to: the first day the balance is at its
// lowest. The floor breach, when there is one, is the first day below it.
// Both read each day's low, as the projection's minDate and floorBreachDate
// read every flow's balance.
export function restingMarks(
  days: CashDay[],
  floor: number,
): { low: number; breach: number | null } {
  let low = 0;
  days.forEach((day, index) => {
    if (day.low < (days[low]?.low ?? day.low)) low = index;
  });
  const breach = floor > 0 ? days.findIndex((day) => day.low < floor) : -1;
  return { low, breach: breach === -1 ? null : breach };
}

// The day under a pointer `x` across a plot `width` wide, where each of
// `count` days takes an equal slot.
export function dayAt(x: number, width: number, count: number): number {
  if (count <= 1 || width <= 0) return 0;
  return Math.min(Math.max(Math.floor((x / width) * count), 0), count - 1);
}
