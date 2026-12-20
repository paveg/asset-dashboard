import {
  isoDateSchema,
  yearMonthSchema,
  yenSchema,
  type AccountSummary,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type {
  CashEvent,
  ScopeProjection,
  WithdrawalBasis,
} from "@asset-dashboard/db/domain/cash-flow";
import {
  bankLabels,
  eventHref,
  eventTag,
  floorSentence,
  isWithdrawal,
  lowDay,
  parseStoredScope,
  reserveSummary,
  shortfalls,
  viewOf,
  withdrawalTag,
  type CashForecast,
} from "./cash-scope.ts";
import { NO_FILTERS, parseView } from "./transaction-view.ts";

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
  excludedCards: [],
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

function manual(
  id: number,
  day: string,
  amount: number,
  balanceAfter: number,
  description: string,
): CashEvent {
  return {
    kind: "manual",
    manualFlowId: id,
    accountExternalId: "a",
    date: date(day),
    amount: yen(amount),
    description,
    balanceAfter: yen(balanceAfter),
  };
}

// The projection the domain would build from a start balance and events,
// against a floor of 100,000.
function projected(startBalance: number, events: CashEvent[]): ScopeProjection {
  let minBalance = startBalance;
  let minDate = date("2026-12-02");
  for (const event of events) {
    if (event.balanceAfter < minBalance) {
      minBalance = event.balanceAfter;
      minDate = event.date;
    }
  }
  const breach =
    startBalance < 100_000
      ? date("2026-12-02")
      : events.find((e) => e.balanceAfter < 100_000)?.date;
  return {
    effectiveFrom: date("2026-12-02"),
    startBalance: yen(startBalance),
    endBalance: yen(events.at(-1)?.balanceAfter ?? startBalance),
    minBalance: yen(minBalance),
    minDate,
    floor: yen(100_000),
    floorBreachDate: breach ?? null,
    events,
  };
}

describe("floorSentence", () => {
  it("names the event that first went below the floor, not the one at the low", () => {
    const projection = projected(150_000, [
      manual(1, "2026-12-05", -60_000, 90_000, "家賃"),
      manual(2, "2026-12-10", -40_000, 50_000, "旅行"),
    ]);
    expect(floorSentence(projection)).toBe("12/5の家賃の後、安全ライン ¥100,000 を下回ります");
    expect(lowDay(projection)).toBe("12/10");
  });

  it("says the balance is already below when it starts below the floor", () => {
    const projection = projected(80_000, [manual(2, "2026-12-10", -40_000, 40_000, "旅行")]);
    expect(floorSentence(projection)).toBe("今の残高が安全ライン ¥100,000 を下回っています");
  });

  it("names an event on the first day when it is what crosses the floor", () => {
    const projection = projected(120_000, [manual(1, "2026-12-02", -30_000, 90_000, "家賃")]);
    expect(floorSentence(projection)).toBe("12/2の家賃の後、安全ライン ¥100,000 を下回ります");
  });

  it("describes the low as now when no event takes the balance lower", () => {
    const projection = projected(500_000, [manual(1, "2026-12-25", 250_000, 750_000, "給与")]);
    expect(lowDay(projection)).toBe("今");
    expect(floorSentence(projection)).toBe(
      "今の残高がこの期間の最低です。安全ライン ¥100,000 を下回りません",
    );
  });

  it("dates a later low that stays above the floor", () => {
    const projection = projected(500_000, [manual(1, "2026-12-10", -180_000, 320_000, "カード")]);
    expect(lowDay(projection)).toBe("12/10");
    expect(floorSentence(projection)).toBe("安全ライン ¥100,000 を下回りません");
  });
});

function withBanks(...accounts: AccountSummary[]): CashForecast {
  return {
    ...forecast,
    banks: accounts.map((account) => ({
      ...scope(500_000),
      account,
      balanceDate: date("2026-11-30"),
    })),
  };
}

describe("shortfalls", () => {
  const falling = {
    ...projected(150_000, [manual(1, "2026-12-05", -60_000, 90_000, "家賃")]),
    account: bankA,
    balanceDate: date("2026-11-30"),
  };
  const low = { ...projected(80_000, []), account: bankB, balanceDate: date("2026-11-30") };
  const steady = { ...projected(500_000, []), account: bankB, balanceDate: date("2026-11-30") };
  const total = projected(650_000, []);
  const withProjections = (banks: CashForecast["banks"]): CashForecast => ({
    ...forecast,
    total,
    banks,
  });

  it("names each bank that falls below its floor in the total", () => {
    const both = withProjections([falling, low]);
    expect(shortfalls(both, viewOf(both, { kind: "total" }))).toEqual([
      "A銀行は12/5に安全ライン ¥100,000 を下回ります",
      "B銀行は今、安全ライン ¥100,000 を下回っています",
    ]);
  });

  it("says nothing when every bank stays above its floor", () => {
    const fine = withProjections([steady]);
    expect(shortfalls(fine, viewOf(fine, { kind: "total" }))).toEqual([]);
  });

  it("gives a bank's own floor sentence in its scope, and nothing for another bank", () => {
    const both = withProjections([falling, steady]);
    expect(shortfalls(both, viewOf(both, { kind: "bank", externalId: "a" }))).toEqual([
      "12/5の家賃の後、安全ライン ¥100,000 を下回ります",
    ]);
    expect(shortfalls(both, viewOf(both, { kind: "bank", externalId: "b" }))).toEqual([]);
  });
});

describe("bankLabels", () => {
  it("uses the institution alone when no other bank shares it", () => {
    const labelOf = bankLabels([bankA, bankB]);
    expect(labelOf(bankA)).toBe("A銀行");
    expect(labelOf(bankB)).toBe("B銀行");
  });

  it("adds the account name where two banks share an institution", () => {
    const main: AccountSummary = {
      externalId: "main",
      name: "代表口座",
      institution: "住信SBIネット銀行",
    };
    const goal: AccountSummary = {
      externalId: "goal",
      name: "目的別口座",
      institution: "住信SBIネット銀行",
    };
    const labelOf = bankLabels([main, goal, bankB]);
    expect(labelOf(main)).toBe("住信SBIネット銀行 代表口座");
    expect(labelOf(goal)).toBe("住信SBIネット銀行 目的別口座");
    expect(labelOf(bankB)).toBe("B銀行");
  });

  it("numbers banks that share both institution and name", () => {
    const first: AccountSummary = { externalId: "1", name: "普通預金", institution: "A銀行" };
    const second: AccountSummary = { externalId: "2", name: "普通預金", institution: "A銀行" };
    const labelOf = bankLabels([first, second]);
    expect(labelOf(first)).not.toBe(labelOf(second));
  });

  it("labels a transfer between two banks at one institution with two names", () => {
    const main: AccountSummary = {
      externalId: "main",
      name: "代表口座",
      institution: "住信SBIネット銀行",
    };
    const goal: AccountSummary = {
      externalId: "goal",
      name: "目的別口座",
      institution: "住信SBIネット銀行",
    };
    const view = viewOf(withBanks(main, goal), { kind: "total" });
    expect(view.labelOf(main)).not.toBe(view.labelOf(goal));
    expect(viewOf(withBanks(main, goal), { kind: "bank", externalId: "goal" }).label).toBe(
      "住信SBIネット銀行 目的別口座",
    );
  });
});

describe("withdrawalTag", () => {
  const period = { periodStart: date("2026-11-16"), periodEnd: date("2026-12-15") };

  it("tags every withdrawal whose amount can still change, and only those", () => {
    expect(withdrawalTag({ kind: "confirmed" })).toBeNull();
    expect(withdrawalTag({ kind: "unconfirmed" })?.label).toBe("未確定");
    expect(withdrawalTag({ kind: "estimated", ...period, open: false })).toEqual({
      label: "見込み",
      tip: "11/16〜12/15の利用から計算",
    });
    expect(withdrawalTag({ kind: "estimated", ...period, open: true })).toEqual({
      label: "利用中",
      tip: "11/16〜12/15の利用。締め日まで増えます",
    });
    expect(withdrawalTag({ kind: "recent", months: 3 })).toEqual({
      label: "見込み",
      tip: "締め日が分からないため、直近3か月で最も多い引き落とし額",
    });
  });
});

const history = (first: string, last: string, least: number, most: number) => ({
  months: 3,
  first: date(first),
  last: date(last),
  least: yen(least),
  most: yen(most),
  payments: ["september", "october", "november"],
});

function periodic(amount: number, transferAccountExternalId: string | null): CashEvent {
  return {
    kind: "periodic",
    accountExternalId: "bank",
    transferAccountExternalId,
    categoryMinor: "水道代",
    history: history("2026-09-15", "2026-11-16", 2_233, 3_300),
    date: date("2026-12-15"),
    amount: yen(amount),
    description: "水道料金",
    balanceAfter: yen(450_000),
  };
}

describe("eventTag", () => {
  it("tags an expected loan repayment as an estimate from its series", () => {
    const event: CashEvent = {
      kind: "loan_repayment",
      accountExternalId: "bank",
      categoryMinor: "自動車ローン",
      lastPaymentDate: date("2026-11-24"),
      history: history("2026-09-23", "2026-11-24", 38_500, 38_500),
      date: date("2026-12-23"),
      amount: yen(-38_500),
      description: "ローン",
      balanceAfter: yen(450_100),
    };

    expect(eventTag(event)).toEqual({
      label: "見込み",
      tip: "自動車ローン。3か月分（9/23〜11/24、¥38,500）から推定",
    });
  });

  it("tags an expected income as an estimate from its series", () => {
    const event: CashEvent = {
      kind: "income",
      accountExternalId: "bank",
      categoryMinor: "給与",
      history: history("2026-09-25", "2026-11-25", 280_000, 310_000),
      date: date("2026-12-25"),
      amount: yen(280_000),
      description: "給与 テスト商事",
      balanceAfter: yen(450_000),
    };

    expect(eventTag(event)).toEqual({
      label: "見込み",
      tip: "給与。3か月分（9/25〜11/25、¥280,000〜¥310,000）から推定",
    });
  });

  it("tags a salary expected in the month it pays less every year with those years' pay", () => {
    const event: CashEvent = {
      kind: "income",
      accountExternalId: "bank",
      categoryMinor: "給与",
      history: history("2027-08-13", "2027-10-15", 312_000, 313_000),
      dips: [
        { month: v.parse(yearMonthSchema, "2025-11"), amount: yen(130_000) },
        { month: v.parse(yearMonthSchema, "2026-11"), amount: yen(131_000) },
      ],
      date: date("2027-11-15"),
      amount: yen(132_117),
      description: "給与 テスト商事",
      balanceAfter: yen(450_000),
    };

    expect(eventTag(event)).toEqual({
      label: "見込み",
      tip: "給与。11月は例年少なめ（2025年 ¥130,000、2026年 ¥131,000）。3か月分（8/13〜10/15、¥312,000〜¥313,000）から推定",
    });
  });

  it("tags an expected periodic flow as an estimate from its series", () => {
    expect(eventTag(periodic(-3_300, null))).toEqual({
      label: "見込み",
      tip: "水道代。3か月分（9/15〜11/16、¥2,233〜¥3,300）から推定",
    });
  });
});

describe("isWithdrawal", () => {
  it("counts a periodic outflow, but not an inflow or a transfer between banks", () => {
    expect(isWithdrawal(periodic(-3_300, null))).toBe(true);
    expect(isWithdrawal(periodic(1_000, null))).toBe(false);
    expect(isWithdrawal(periodic(-50_000, "savings"))).toBe(false);
    expect(isWithdrawal(periodic(50_000, "bank"))).toBe(false);
  });
});

// The view of the 明細 an event opens, as the screen reads its link, or null.
function viewOfHref(event: CashEvent) {
  const href = eventHref(event);
  return href === null
    ? null
    : parseView(
        new URL(href, "https://example.com").searchParams,
        v.parse(yearMonthSchema, "2026-12"),
      );
}

describe("eventHref", () => {
  it("opens the payments of the history an expected flow's tag names, and no other", () => {
    expect(viewOfHref(periodic(-3_300, null))).toEqual({
      period: { kind: "range", from: "2026-09-15", to: "2026-11-16" },
      ...NO_FILTERS,
      account: "bank",
      ids: ["september", "october", "november"],
    });
  });

  it("opens a card's spending over the billing period its estimate sums, and nothing for a statement", () => {
    const withdrawal = (basis: WithdrawalBasis): CashEvent => ({
      kind: "card_withdrawal",
      accountExternalId: "bank",
      card: { externalId: "card", name: "カード", institution: "Aカード" },
      statementMonth: v.parse(yearMonthSchema, "2026-11"),
      basis,
      date: date("2026-12-10"),
      amount: yen(-20_000),
      description: "カード",
      balanceAfter: yen(480_000),
    });
    const period = { periodStart: date("2026-10-16"), periodEnd: date("2026-11-15") };

    expect(viewOfHref(withdrawal({ kind: "estimated", ...period, open: false }))).toEqual({
      period: { kind: "range", from: "2026-10-16", to: "2026-11-15" },
      ...NO_FILTERS,
      account: "card",
      billed: true,
    });
    expect(viewOfHref(withdrawal({ kind: "confirmed" }))).toBeNull();
  });
});

it("shows the margin at the minimum, including its date", () => {
  expect(reserveSummary(scope(150000))).toBe(
    "全口座合計の最低残高日 2026/12/10\n余裕額 ¥50,000（最低確保残高 ¥100,000）",
  );
  expect(reserveSummary(scope(90000))).toBe(
    "全口座合計の最低残高日 2026/12/10\n不足額 ¥10,000（最低確保残高 ¥100,000）",
  );
});
