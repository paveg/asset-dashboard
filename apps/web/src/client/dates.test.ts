import { isoDateSchema, yearMonthSchema } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cashFlowFreshness,
  currentMonth,
  defaultMonth,
  formatAge,
  formatDayWithWeekday,
  formatJstTime,
  parseMonth,
  parseStoredMonth,
  shiftMonth,
} from "./dates.ts";

describe("formatJstTime", () => {
  it("reads an instant on the clock in Japan, across the date line", () => {
    expect(formatJstTime("2026-12-03T15:52:00.000Z")).toBe("12/4 0:52");
    expect(formatJstTime("2026-12-31T14:59:00Z")).toBe("12/31 23:59");
  });
});

describe("formatAge", () => {
  const now = new Date("2026-12-04T03:00:00Z");
  it("says how long ago in the largest whole unit", () => {
    expect(formatAge("2026-12-04T02:59:30Z", now)).toBe("たった今");
    expect(formatAge("2026-12-04T02:48:00Z", now)).toBe("12分前");
    expect(formatAge("2026-12-03T23:30:00Z", now)).toBe("3時間前");
    expect(formatAge("2026-12-02T02:00:00Z", now)).toBe("2日前");
  });
});

describe("formatDayWithWeekday", () => {
  it("adds the weekday", () => {
    expect(formatDayWithWeekday(v.parse(isoDateSchema, "2026-12-04"))).toBe("12/4（金）");
  });
});

const month = (value: string) => v.parse(yearMonthSchema, value);

describe("parseMonth", () => {
  it("reads a month the app shows", () => {
    expect(parseMonth("2026-11")).toBe("2026-11");
    expect(parseMonth("1970-01")).toBe("1970-01");
    expect(parseMonth("2999-12")).toBe("2999-12");
  });

  it("rejects a malformed month or a year outside 1970 to 2999", () => {
    for (const value of ["0099-05", "1000-01", "0000-01", "1969-12", "3000-01", "9999-12"]) {
      expect(parseMonth(value)).toBeNull();
    }
    for (const value of [undefined, null, "", "garbage", "2026-13", "2026-00", "2026-1"]) {
      expect(parseMonth(value)).toBeNull();
    }
  });
});

describe("parseStoredMonth", () => {
  it("falls back to last month for a year outside the range", () => {
    expect(parseStoredMonth("0099-05")).toBe(defaultMonth());
    expect(parseStoredMonth("2026-10")).toBe("2026-10");
  });
});

describe("shiftMonth", () => {
  it("moves across a year boundary both ways", () => {
    expect(shiftMonth(month("2026-12"), 1)).toBe("2027-01");
    expect(shiftMonth(month("2026-01"), -1)).toBe("2025-12");
    expect(shiftMonth(month("2026-11"), -14)).toBe("2025-09");
  });

  it("stops at the first and last month instead of producing an invalid one", () => {
    expect(shiftMonth(month("1970-01"), -1)).toBe("1970-01");
    expect(shiftMonth(month("2999-12"), 1)).toBe("2999-12");
    expect(shiftMonth(month("0099-05"), -1)).toBe("1970-01");
  });

  it("always returns a month that parses back", () => {
    for (const start of ["1970-01", "1999-12", "2026-11", "2999-12"]) {
      for (const delta of [-1, 1, -12, 12, -40_000, 40_000]) {
        const shifted = shiftMonth(month(start), delta);
        expect(parseMonth(shifted)).toBe(shifted);
      }
    }
  });
});

describe("currentMonth", () => {
  afterEach(() => vi.useRealTimers());

  it("is the month in Japan, whatever the device's time zone", () => {
    // 2027-01-01 01:00 in Japan, still 2026-12-31 in UTC and in Los Angeles.
    vi.useFakeTimers({ now: new Date("2026-12-31T16:00:00Z") });
    expect(currentMonth()).toBe("2027-01");
    expect(defaultMonth()).toBe("2026-12");
  });

  it("turns at midnight in Japan", () => {
    vi.useFakeTimers({ now: new Date("2026-11-30T14:59:59Z") });
    expect(currentMonth()).toBe("2026-11");
    vi.setSystemTime(new Date("2026-11-30T15:00:00Z"));
    expect(currentMonth()).toBe("2026-12");
  });
});

const at = (time: string) => new Date(`2026-12-02T${time}:00+09:00`);

describe("cash flow freshness", () => {
  it("distinguishes unknown and fresh reads in Japan", () => {
    expect(cashFlowFreshness(null, at("01:15"))).toEqual({
      label: "入出金の最終取得 不明",
      overdue: false,
    });
    expect(cashFlowFreshness("2026-12-01T15:30:00Z", at("01:15"))).toEqual({
      label: "入出金の最終取得 12/2 0:30 JST",
      overdue: false,
    });
  });
  it.each([
    ["00:29", "01:14", "01:15"],
    ["06:59", "07:44", "07:45"],
    ["12:29", "13:14", "13:15"],
    ["18:29", "19:14", "19:15"],
  ])("allows 45 minutes after the slot following %s", (read, before, due) => {
    expect(cashFlowFreshness(at(read).toISOString(), at(before)).overdue).toBe(false);
    expect(cashFlowFreshness(at(read).toISOString(), at(due)).overdue).toBe(true);
  });
  it("checks yesterday's evening slot across midnight", () => {
    expect(cashFlowFreshness("2026-12-01T18:29:00+09:00", at("00:05")).overdue).toBe(true);
    expect(cashFlowFreshness("2026-12-01T18:30:00+09:00", at("00:05")).overdue).toBe(false);
  });
});
