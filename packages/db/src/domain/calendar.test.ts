import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { isoDateSchema, yearMonthSchema } from "../types.ts";
import {
  addDays,
  addMonths,
  dayInMonth,
  endOfMonth,
  monthlyOccurrences,
  monthsBetween,
} from "./calendar.ts";

const month = (value: string) => v.parse(yearMonthSchema, value);
const date = (value: string) => v.parse(isoDateSchema, value);

describe("addMonths", () => {
  it("moves across year boundaries both ways", () => {
    expect(addMonths(month("2026-12"), 1)).toBe("2027-01");
    expect(addMonths(month("2026-01"), -1)).toBe("2025-12");
    expect(addMonths(month("2026-11"), -14)).toBe("2025-09");
    expect(addMonths(month("2026-11"), 0)).toBe("2026-11");
  });

  it("counts every month of a year below 100, which Date reads as 19xx", () => {
    expect(addMonths(month("0000-01"), 1)).toBe("0000-02");
    expect(addMonths(month("0050-12"), 1)).toBe("0051-01");
    expect(addMonths(month("0099-12"), 1)).toBe("0100-01");
    expect(addMonths(month("0100-01"), -1)).toBe("0099-12");
  });

  it("reaches the last month a YearMonth can hold", () => {
    expect(addMonths(month("9990-01"), 119)).toBe("9999-12");
  });

  it("steps one month at a time through every month from 0000 to 9999", () => {
    let at = month("0000-01");
    for (let i = 1; i < 10_000 * 12; i += 1) {
      const next = addMonths(at, 1);
      expect(monthsBetween(at, next)).toBe(1);
      expect(next > at).toBe(true);
      at = next;
    }
    expect(at).toBe("9999-12");
  });
});

describe("monthlyOccurrences", () => {
  it("includes the days that fall on the first or last day of the range", () => {
    expect(monthlyOccurrences(5, date("2026-12-05"), date("2027-02-05"))).toEqual([
      "2026-12-05",
      "2027-01-05",
      "2027-02-05",
    ]);
    expect(monthlyOccurrences(5, date("2026-12-06"), date("2027-02-04"))).toEqual(["2027-01-05"]);
  });
});

describe("monthsBetween", () => {
  it("counts the months from one month to another, negative when earlier", () => {
    expect(monthsBetween(month("2026-01"), month("2026-01"))).toBe(0);
    expect(monthsBetween(month("2025-12"), month("2026-01"))).toBe(1);
    expect(monthsBetween(month("2026-01"), month("2025-12"))).toBe(-1);
    expect(monthsBetween(month("0000-01"), month("9999-12"))).toBe(119_999);
  });
});

describe("days in a year below 100", () => {
  it("adds days, finds the month's end, and clamps a day to it", () => {
    expect(addDays(date("0099-12-31"), 1)).toBe("0100-01-01");
    expect(addDays(date("0005-03-01"), -1)).toBe("0005-02-28");
    expect(endOfMonth(date("0004-02-10"))).toBe("0004-02-29");
    expect(dayInMonth(month("0005-02"), 31)).toBe("0005-02-28");
    expect(dayInMonth(month("0000-02"), 31)).toBe("0000-02-29");
    expect(dayInMonth(month("9999-12"), 31)).toBe("9999-12-31");
  });

  it("matches a later year's calendar for a year above 99", () => {
    expect(addDays(date("2026-12-31"), 1)).toBe("2027-01-01");
    expect(endOfMonth(date("2028-02-01"))).toBe("2028-02-29");
    expect(dayInMonth(month("2026-11"), 31)).toBe("2026-11-30");
  });
});
