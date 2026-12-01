import { yearMonthSchema } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { parseMonth } from "./dates.ts";
import { monthlyHref } from "./report-month.ts";

describe("monthlyHref", () => {
  it("puts the month in the query, where parseMonth reads it back", () => {
    const href = monthlyHref(v.parse(yearMonthSchema, "2026-09"));
    expect(href).toBe("/monthly?month=2026-09");
    expect(parseMonth(new URL(href, "https://example.com").searchParams.get("month"))).toBe(
      "2026-09",
    );
  });
});
