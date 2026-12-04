import { describe, expect, it } from "vitest";
import { yenSchema, type BillingSource } from "@asset-dashboard/db/types";
import * as v from "valibot";
import {
  billingNote,
  bodyOf,
  dayLabel,
  draftOf,
  sameDraft,
  savedOf,
  type Draft,
} from "./card-settings.ts";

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
    const rule = { closingDay: 31, withdrawalDay: 27, withdrawalMonthOffset: 2 as const };
    const row = {
      card,
      bank: { externalId: "a", source: "configured" as const },
      billing: { source: "configured" as const, rule },
    };
    expect(sameDraft(draftOf(row), savedOf(row))).toBe(true);
    expect(bodyOf(draftOf(row))).toEqual({ bankExternalId: "a", billing: rule });
  });
});

describe("draftOf", () => {
  it("preselects a derived bank that is not saved yet, so saving makes it explicit", () => {
    const row = {
      card,
      bank: { externalId: "a", source: "derived" as const },
      billing: { source: "none" as const, reason: "few-withdrawals" as const },
    };

    expect(savedOf(row).bankExternalId).toBeNull();
    expect(sameDraft(draftOf(row), savedOf(row))).toBe(false);
    expect(bodyOf(draftOf(row))).toEqual({ bankExternalId: "a", billing: null });
  });

  it("preselects an inferred rule, so saving makes it configured", () => {
    const rule = { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 as const };
    const row = {
      card,
      bank: { externalId: "a", source: "derived" as const },
      billing: {
        source: "inferred" as const,
        rule,
        earliestClosingDay: null,
        matchedMonths: 5,
        checkedMonths: 6,
      },
    };

    expect(savedOf(row)).toEqual(empty);
    expect(bodyOf(draftOf(row))).toEqual({ bankExternalId: "a", billing: rule });
  });

  it("leaves the rule empty for a card expected at its recent bills", () => {
    const row = {
      card,
      bank: { externalId: "a", source: "derived" as const },
      billing: recent,
    };

    expect(bodyOf(draftOf(row))).toEqual({ bankExternalId: "a", billing: null });
  });
});

const recent: BillingSource = {
  source: "recent",
  withdrawalDay: 27,
  amount: v.parse(yenSchema, 42_000),
  months: 3,
  reason: "ambiguous",
};

describe("billingNote", () => {
  it("says how the forecast takes each card's withdrawals", () => {
    expect(
      billingNote(
        {
          source: "inferred",
          rule: { closingDay: 15, withdrawalDay: 10, withdrawalMonthOffset: 1 },
          earliestClosingDay: null,
          matchedMonths: 5,
          checkedMonths: 6,
        },
        empty,
      ),
    ).toBe("締め日と引き落とし日は、6か月中5か月の引き落とし額と一致します");
    expect(
      billingNote(
        {
          source: "inferred",
          rule: { closingDay: 31, withdrawalDay: 26, withdrawalMonthOffset: 1 },
          earliestClosingDay: 18,
          matchedMonths: 6,
          checkedMonths: 6,
        },
        empty,
      ),
    ).toBe(
      "締め日は18日〜末日のどこか。多めに見て末日締めで見積もり、次の引き落としには18日締めの翌日からの利用を数えます",
    );
    expect(billingNote(recent, empty)).toBe(
      "締め日の候補を1つに絞れません。毎月27日に、直近3か月で最も多い¥42,000を見込みます",
    );
    expect(billingNote({ source: "none", reason: "few-withdrawals" }, empty)).toBe(
      "引き落としの履歴が3か月分ありません。利用分は見込みに入れていません",
    );
  });

  it("calls a rule saved since the row loaded configured", () => {
    expect(
      billingNote(recent, {
        bankExternalId: "a",
        closingDay: 31,
        withdrawalDay: 27,
        withdrawalMonthOffset: 1,
      }),
    ).toBe("設定した締め日と引き落とし日で見込みます");
  });
});

describe("dayLabel", () => {
  it("reads 31 as the month end", () => {
    expect(dayLabel(31)).toBe("末日");
    expect(dayLabel(15)).toBe("15日");
  });
});
