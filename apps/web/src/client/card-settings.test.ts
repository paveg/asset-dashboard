import { describe, expect, it } from "vitest";
import { bodyOf, dayLabel, draftOf, type Draft } from "./card-settings.ts";

const empty: Draft = {
  bankExternalId: null,
  closingDay: null,
  withdrawalDay: null,
  withdrawalMonthOffset: null,
};

describe("bodyOf", () => {
  it("saves a bank with its full billing rule", () => {
    expect(
      bodyOf({ bankExternalId: "a", closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 }),
    ).toEqual({
      bankExternalId: "a",
      billing: { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 },
    });
  });

  it("saves a bank alone when no rule field is chosen", () => {
    expect(bodyOf({ ...empty, bankExternalId: "a" })).toEqual({
      bankExternalId: "a",
      billing: null,
    });
  });

  it("cannot save without a bank or with a rule only partly chosen", () => {
    expect(bodyOf({ ...empty, closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 })).toBe(
      null,
    );
    expect(bodyOf({ ...empty, bankExternalId: "a", closingDay: 15 })).toBeNull();
  });

  it("round-trips a saved setting through the form", () => {
    const row = {
      card: { externalId: "c", name: "カード", institution: "Aカード" },
      bankExternalId: "a",
      billing: { closingDay: 31, withdrawalDay: 27, withdrawalMonthOffset: 2 as const },
    };
    expect(bodyOf(draftOf(row))).toEqual({
      bankExternalId: row.bankExternalId,
      billing: row.billing,
    });
  });
});

describe("dayLabel", () => {
  it("reads 31 as the month end", () => {
    expect(dayLabel(31)).toBe("末日");
    expect(dayLabel(15)).toBe("15日");
  });
});
