import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { scrapeResultSchema, yearMonthSchema } from "./types.ts";

const transaction = {
  externalId: "tx-1",
  accountExternalId: "bank",
  date: "2026-11-01",
  amount: -1_200,
  categoryMajor: "食費",
  categoryMinor: null,
  description: "lunch",
  isTransfer: false,
};

function withTransaction(override: Partial<typeof transaction>) {
  return {
    fetchedAt: "2026-12-01T00:00:00Z",
    accounts: [{ externalId: "bank", name: "Main", institution: "Test Bank", type: "bank" }],
    transactions: [{ ...transaction, ...override }],
    snapshots: [],
  };
}

describe("scrapeResultSchema", () => {
  it("accepts a well-formed result", () => {
    expect(v.safeParse(scrapeResultSchema, withTransaction({})).success).toBe(true);
  });

  it.each([
    ["a fractional amount", { amount: -1.5 }],
    ["an impossible date", { date: "2026-02-30" }],
    ["an account missing from the result", { accountExternalId: "missing" }],
  ])("rejects %s", (_, override) => {
    expect(v.safeParse(scrapeResultSchema, withTransaction(override)).success).toBe(false);
  });
});

describe("yearMonthSchema", () => {
  it("accepts YYYY-MM", () => {
    expect(v.safeParse(yearMonthSchema, "2026-11").success).toBe(true);
  });

  it.each(["2026-13", "2026-1", "bad", "2026-11-01"])("rejects %s", (value) => {
    expect(v.safeParse(yearMonthSchema, value).success).toBe(false);
  });
});
