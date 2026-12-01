import * as v from "valibot";
import { isoDateSchema, type IsoDate } from "../types.ts";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function jstDateOf(instant: Date): IsoDate {
  return isoDateOf(new Date(instant.getTime() + JST_OFFSET_MS));
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const { year, month, day } = partsOf(date);
  return isoDateOf(new Date(Date.UTC(year, month, day + days)));
}

export function endOfMonth(date: IsoDate): IsoDate {
  const { year, month } = partsOf(date);
  return isoDateOf(new Date(Date.UTC(year, month + 1, 0)));
}

// The dates in [from, to] that fall on dayOfMonth, moved to the last day of
// any month shorter than dayOfMonth.
export function monthlyOccurrences(dayOfMonth: number, from: IsoDate, to: IsoDate): IsoDate[] {
  const start = partsOf(from);
  const end = partsOf(to);
  const dates: IsoDate[] = [];
  for (let index = start.year * 12 + start.month; index <= end.year * 12 + end.month; index++) {
    const year = Math.floor(index / 12);
    const month = index % 12;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const date = isoDateOf(new Date(Date.UTC(year, month, Math.min(dayOfMonth, lastDay))));
    if (from <= date && date <= to) dates.push(date);
  }
  return dates;
}

function partsOf(date: IsoDate) {
  const instant = new Date(`${date}T00:00:00Z`);
  return {
    year: instant.getUTCFullYear(),
    month: instant.getUTCMonth(),
    day: instant.getUTCDate(),
  };
}

function isoDateOf(instant: Date): IsoDate {
  return v.parse(isoDateSchema, instant.toISOString().slice(0, 10));
}
