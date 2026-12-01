import { isoDateSchema, yenSchema, type AccountSummary } from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { parseStoredScope, viewOf, type CashForecast } from "./cash-scope.ts";

const date = (value: string) => v.parse(isoDateSchema, value);
const yen = (value: number) => v.parse(yenSchema, value);

function scope(minBalance: number) {
  return {
    effectiveFrom: date("2026-12-02"),
    startBalance: yen(500_000),
    endBalance: yen(500_000),
    minBalance: yen(minBalance),
    minDate: date("2026-12-10"),
    floor: yen(100_000),
    floorBreachDate: minBalance < 100_000 ? date("2026-12-10") : null,
    events: [],
  };
}

const bankA: AccountSummary = { externalId: "a", name: "普通預金", institution: "A銀行" };
const bankB: AccountSummary = { externalId: "b", name: "普通預金", institution: "B銀行" };

const forecast: CashForecast = {
  from: date("2026-12-02"),
  to: date("2026-12-31"),
  total: scope(600_000),
  banks: [
    { ...scope(48_200), account: bankA, balanceDate: date("2026-11-30") },
    { ...scope(631_400), account: bankB, balanceDate: date("2026-11-30") },
  ],
  unmappedCards: [],
  suggestions: [
    {
      destination: bankA,
      deadline: date("2026-12-09"),
      shortfall: yen(51_800),
      transfers: [{ source: bankB, amount: yen(51_800) }],
      uncovered: yen(0),
    },
  ],
};

describe("parseStoredScope", () => {
  it("reads back a stored bank scope", () => {
    expect(parseStoredScope('{"kind":"bank","externalId":"a"}')).toEqual({
      kind: "bank",
      externalId: "a",
    });
  });

  it("falls back to the total for a missing, malformed or unknown value", () => {
    for (const raw of [undefined, "", "not json", '{"kind":"bank"}', '{"kind":"card"}', "null"]) {
      expect(parseStoredScope(raw)).toEqual({ kind: "total" });
    }
  });
});

describe("viewOf", () => {
  it("shows a bank's projection and only the suggestions that fill it", () => {
    const view = viewOf(forecast, { kind: "bank", externalId: "a" });
    expect(view.label).toBe("A銀行");
    expect(view.projection.minBalance).toBe(48_200);
    expect(view.suggestions).toHaveLength(1);

    expect(viewOf(forecast, { kind: "bank", externalId: "b" }).suggestions).toEqual([]);
  });

  it("falls back to the total when the stored bank is gone", () => {
    const view = viewOf(forecast, { kind: "bank", externalId: "closed" });
    expect(view.scope).toEqual({ kind: "total" });
    expect(view.label).toBe("合計");
    expect(view.projection.minBalance).toBe(600_000);
    expect(view.suggestions).toHaveLength(1);
  });
});
