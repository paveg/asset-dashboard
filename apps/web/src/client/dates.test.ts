import { yearMonthSchema } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentMonth, defaultMonth, parseMonth, parseStoredMonth, shiftMonth } from "./dates.ts";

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
