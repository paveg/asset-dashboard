import { describe, expect, it } from "vitest";
import { bodyOf, dayLabel, draftOf, sameDraft, savedOf, type Draft } from "./card-settings.ts";

const card = { externalId: "c", name: "カード", institution: "Aカード" };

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
      card,
      bank: { externalId: "a", source: "configured" as const },
      billing: { closingDay: 31, withdrawalDay: 27, withdrawalMonthOffset: 2 as const },
    };
    expect(sameDraft(draftOf(row), savedOf(row))).toBe(true);
    expect(bodyOf(draftOf(row))).toEqual({ bankExternalId: "a", billing: row.billing });
  });
});

describe("draftOf", () => {
  it("preselects a derived bank that is not saved yet, so saving makes it explicit", () => {
    const row = { card, bank: { externalId: "a", source: "derived" as const }, billing: null };

    expect(savedOf(row).bankExternalId).toBeNull();
    expect(sameDraft(draftOf(row), savedOf(row))).toBe(false);
    expect(bodyOf(draftOf(row))).toEqual({ bankExternalId: "a", billing: null });
  });
});

describe("dayLabel", () => {
  it("reads 31 as the month end", () => {
    expect(dayLabel(31)).toBe("末日");
    expect(dayLabel(15)).toBe("15日");
  });
});
