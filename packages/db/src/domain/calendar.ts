import * as v from "valibot";
import { isoDateSchema, yearMonthSchema, type IsoDate, type YearMonth } from "../types.ts";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function jstDateOf(instant: Date): IsoDate {
  return isoDateOf(new Date(instant.getTime() + JST_OFFSET_MS));
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const { year, month, day } = partsOf(date);
  return isoDateOf(new Date(Date.UTC(year, month, day + days)));
}

// The number of days from `from` to `to`, negative when `to` is earlier.
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

export function endOfMonth(date: IsoDate): IsoDate {
  const { year, month } = partsOf(date);
  return isoDateOf(new Date(Date.UTC(year, month + 1, 0)));
}

export function monthOf(date: IsoDate): YearMonth {
  return v.parse(yearMonthSchema, date.slice(0, 7));
}

export function addMonths(month: YearMonth, months: number): YearMonth {
  const date = isoDateOf(new Date(Date.UTC(yearOf(month), monthIndexOf(month) + months, 1)));
  return monthOf(date);
}

// The number of months from `from` to `to`, negative when `to` is earlier.
export function monthsBetween(from: YearMonth, to: YearMonth): number {
  return (yearOf(to) - yearOf(from)) * 12 + monthIndexOf(to) - monthIndexOf(from);
}

// dayOfMonth in `month`, moved to the last day when the month is shorter.
export function dayInMonth(month: YearMonth, dayOfMonth: number): IsoDate {
  const year = yearOf(month);
  const index = monthIndexOf(month);
  const lastDay = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return isoDateOf(new Date(Date.UTC(year, index, Math.min(dayOfMonth, lastDay))));
}

// Saturday and Sunday move to the Monday after. Holidays stay put.
export function nextWeekday(date: IsoDate): IsoDate {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 6 ? addDays(date, 2) : weekday === 0 ? addDays(date, 1) : date;
}

// Saturday and Sunday move to the Friday before. Holidays stay put.
export function previousWeekday(date: IsoDate): IsoDate {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 6 ? addDays(date, -1) : weekday === 0 ? addDays(date, -2) : date;
}

// The dates in [from, to] that fall on dayOfMonth, moved to the last day of
// any month shorter than dayOfMonth.
export function monthlyOccurrences(dayOfMonth: number, from: IsoDate, to: IsoDate): IsoDate[] {
  const dates: IsoDate[] = [];
  for (let month = monthOf(from); month <= monthOf(to); month = addMonths(month, 1)) {
    const date = dayInMonth(month, dayOfMonth);
    if (from <= date && date <= to) dates.push(date);
  }
  return dates;
}

function yearOf(month: YearMonth): number {
  return Number(month.slice(0, 4));
}

function monthIndexOf(month: YearMonth): number {
  return Number(month.slice(5, 7)) - 1;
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
