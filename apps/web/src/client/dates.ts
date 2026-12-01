import { yearMonthSchema, type IsoDate, type YearMonth } from "@asset-dashboard/db/types";
import * as v from "valibot";

export function currentMonth(): YearMonth {
  return toYearMonth(new Date());
}

export function shiftMonth(month: YearMonth, delta: number): YearMonth {
  const date = new Date(`${month}-01T00:00:00`);
  date.setMonth(date.getMonth() + delta);
  return toYearMonth(date);
}

export function parseStoredMonth(value: string | undefined): YearMonth {
  const parsed = v.safeParse(yearMonthSchema, value);
  return parsed.success ? parsed.output : shiftMonth(currentMonth(), -1);
}

function toYearMonth(date: Date): YearMonth {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return v.parse(yearMonthSchema, `${date.getFullYear()}-${month}`);
}

export function monthOf(date: IsoDate): YearMonth {
  return v.parse(yearMonthSchema, date.slice(0, 7));
}

// "2026-12-10" reads "12/10".
export function formatDay(date: IsoDate): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

// "2026-11" reads "11月", or "2026年11月" with the year.
export function formatMonth(month: YearMonth, withYear = false): string {
  const label = `${Number(month.slice(5, 7))}月`;
  return withYear ? `${month.slice(0, 4)}年${label}` : label;
}

// "2026-11" reads "2026/11", for chart axes.
export function formatAxisMonth(month: YearMonth): string {
  return `${month.slice(0, 4)}/${Number(month.slice(5, 7))}`;
}

// Days from `from` to `to`, counting neither end: 12-01 to 12-10 is 9.
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}
