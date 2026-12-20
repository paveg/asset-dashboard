import { jstDateOf } from "@asset-dashboard/db/domain/calendar";
import { yearMonthSchema, type IsoDate, type YearMonth } from "@asset-dashboard/db/types";
import * as v from "valibot";

// The month in Japan, where the books are kept, wherever the device is.
export function currentMonth(): YearMonth {
  return monthOf(jstDateOf(new Date()));
}

// The months the app shows. A year outside them comes from a typo or a
// corrupted value, never from books someone kept.
const FIRST_MONTH = 1970 * 12;
const LAST_MONTH = 2999 * 12 + 11;

// Counts months from year 0, so the arithmetic never goes through Date,
// which reads a two-digit year as 19xx.
function indexOf(month: YearMonth): number {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
}

// Stops at the first or last month the app shows instead of leaving them.
export function shiftMonth(month: YearMonth, delta: number): YearMonth {
  const index = Math.min(Math.max(indexOf(month) + delta, FIRST_MONTH), LAST_MONTH);
  const year = String(Math.floor(index / 12));
  const monthOfYear = String((index % 12) + 1).padStart(2, "0");
  return v.parse(yearMonthSchema, `${year}-${monthOfYear}`);
}

// A month from outside the app: storage or the URL. Anything that is not a
// month the app shows reads as null.
export function parseMonth(value: string | null | undefined): YearMonth | null {
  const parsed = v.safeParse(yearMonthSchema, value);
  if (!parsed.success) return null;
  const index = indexOf(parsed.output);
  return index >= FIRST_MONTH && index <= LAST_MONTH ? parsed.output : null;
}

// Last month, the latest one whose books are closed.
export function defaultMonth(): YearMonth {
  return shiftMonth(currentMonth(), -1);
}

export function parseStoredMonth(value: string | undefined): YearMonth {
  return parseMonth(value) ?? defaultMonth();
}

export function monthOf(date: IsoDate): YearMonth {
  return v.parse(yearMonthSchema, date.slice(0, 7));
}

// "2026-12-10" reads "12/10".
export function formatDay(date: IsoDate): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

// "2026-12-03" reads "2026/12/3".
export function formatDate(date: IsoDate): string {
  return `${date.slice(0, 4)}/${formatDay(date)}`;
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

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

// "2026-12-04" reads "12/4（金）".
export function formatDayWithWeekday(date: IsoDate): string {
  return `${formatDay(date)}（${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// An instant as the clock in Japan reads it: "2026-12-03T15:52:00Z" reads
// "12/4 0:52".
export function formatJstTime(instant: string): string {
  const jst = new Date(Date.parse(instant) + JST_OFFSET_MS);
  const minutes = String(jst.getUTCMinutes()).padStart(2, "0");
  return `${jst.getUTCMonth() + 1}/${jst.getUTCDate()} ${jst.getUTCHours()}:${minutes}`;
}

// How long before `now` an instant was: "たった今", "12分前", "3時間前",
// "2日前".
export function formatAge(instant: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(instant)) / 60_000);
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}時間前`;
  return `${Math.floor(hours / 24)}日前`;
}

// Days from `from` to `to`, counting neither end: 12-01 to 12-10 is 9.
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

const crawlMinutes = [30, 7 * 60, 12 * 60 + 30, 18 * 60 + 30];
const graceMinutes = 45;

export function cashFlowFreshness(fetchedAt: string | null, now: Date) {
  const cutoff = now.getTime() - graceMinutes * 60_000;
  const midnight = Date.parse(`${jstDateOf(new Date(cutoff))}T00:00:00+09:00`);
  const slots = crawlMinutes.map((minutes) => midnight + minutes * 60_000);
  const due = slots.findLast((slot) => slot <= cutoff) ?? Math.max(...slots) - 86_400_000;
  return {
    label: `入出金の最終取得 ${fetchedAt ? formatJstTime(fetchedAt) + " JST" : "不明"}`,
    overdue: fetchedAt !== null && Date.parse(fetchedAt) < due,
  };
}
