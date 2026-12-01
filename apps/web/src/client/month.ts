import { yearMonthSchema, type YearMonth } from "@asset-dashboard/db/types";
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
  return parsed.success ? parsed.output : currentMonth();
}

function toYearMonth(date: Date): YearMonth {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return v.parse(yearMonthSchema, `${date.getFullYear()}-${month}`);
}
