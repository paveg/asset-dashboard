import {
  isoDateSchema,
  yearMonthSchema,
  yenSchema,
  type AccountType,
  type TransactionRow,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  accountGroups,
  byDay,
  categoryOptions,
  filterRows,
  MAX_IDS,
  NO_FILTERS,
  parseView,
  totalsOf,
  transactionsApiPath,
  transactionsHref,
  viewQuery,
  type TransactionView,
} from "./transaction-view.ts";

const month = (value: string) => v.parse(yearMonthSchema, value);
const date = (value: string) => v.parse(isoDateSchema, value);
const NOVEMBER = month("2026-11");

function read(query: string) {
  return parseView(new URLSearchParams(query), NOVEMBER);
}

function row(
  externalId: string,
  overrides: Partial<Omit<TransactionRow, "amount" | "date">> & {
    amount?: number;
    date?: string;
    type?: AccountType;
  } = {},
): TransactionRow {
  const { amount = -1_000, date: day = "2026-11-10", type = "bank", ...rest } = overrides;
  return {
    externalId,
    date: date(day),
    amount: v.parse(yenSchema, amount),
    description: externalId,
    categoryMajor: "食費",
    categoryMinor: "食料品",
    isTransfer: false,
    excluded: false,
    account: { externalId: `${type}-1`, name: `${type} 1`, type },
    counterpart: null,
    ...rest,
  };
}

// A query naming `count` rows by id.
function idsQuery(count: number) {
  return Array.from({ length: count }, (_, index) => `id=mf-${index}`).join("&");
}

describe("parseView and viewQuery", () => {
  it("read back every filter they write", () => {
    const views: TransactionView[] = [
      { period: { kind: "month", month: month("2026-10") }, ...NO_FILTERS },
      {
        period: { kind: "range", from: date("2026-10-16"), to: date("2026-11-15") },
        account: "card-main",
        category: "収入",
        minor: { name: "給与" },
        kind: "income",
        q: "給与 振込&100%",
        includeExcluded: true,
        counted: true,
        billed: true,
        ids: ["mf-1", "mf-2,3"],
      },
      {
        period: { kind: "month", month: month("2026-10") },
        ...NO_FILTERS,
        category: "収入",
        minor: { name: null },
      },
    ];
    for (const view of views) {
      expect(read(viewQuery(view))).toEqual(view);
    }
  });

  it("writes nothing for an unset filter", () => {
    expect(viewQuery({ period: { kind: "month", month: NOVEMBER }, ...NO_FILTERS })).toBe(
      "month=2026-11",
    );
  });

  it("drops what does not parse and falls back to the given month", () => {
    expect(
      read("month=2026-13&kind=refund&account=&minor=給与&includeExcluded=1&counted=1&id="),
    ).toEqual({
      period: { kind: "month", month: NOVEMBER },
      ...NO_FILTERS,
    });
  });

  it("drops ids past the most a link names", () => {
    expect(read(idsQuery(MAX_IDS)).ids).toHaveLength(MAX_IDS);
    expect(read(idsQuery(MAX_IDS + 1)).ids).toBeNull();
  });

  it("refuses a range the API would refuse", () => {
    expect(read("from=2026-11-15&to=2026-11-14").period).toEqual({
      kind: "month",
      month: NOVEMBER,
    });
    expect(read("from=2026-01-01&to=2027-01-03").period).toEqual({
      kind: "month",
      month: NOVEMBER,
    });
    expect(read("from=2026-01-01&to=2027-01-02").period).toEqual({
      kind: "range",
      from: "2026-01-01",
      to: "2027-01-02",
    });
  });

  it("prefers a month to a range", () => {
    expect(read("month=2026-09&from=2026-10-01&to=2026-10-31").period).toEqual({
      kind: "month",
      month: "2026-09",
    });
  });
});

describe("transactionsHref", () => {
  it("opens the screen on a period narrowed by the filters given", () => {
    const href = transactionsHref(
      { kind: "month", month: NOVEMBER },
      { category: "収入", minor: { name: "給与" } },
    );
    expect(href).toBe(
      `/transactions?month=2026-11&category=${encodeURIComponent("収入")}&minor=${encodeURIComponent("給与")}`,
    );
    expect(read(href.split("?")[1] ?? "")).toMatchObject({
      category: "収入",
      minor: { name: "給与" },
    });
  });

  it("names the rows without a minor with an empty minor", () => {
    const href = transactionsHref(
      { kind: "month", month: NOVEMBER },
      { category: "収入", minor: { name: null } },
    );
    expect(href).toBe(`/transactions?month=2026-11&category=${encodeURIComponent("収入")}&minor=`);
  });
});

describe("transactionsApiPath", () => {
  it("asks for the whole period with the 計算対象外 rows", () => {
    expect(transactionsApiPath({ kind: "month", month: NOVEMBER })).toBe(
      "/api/transactions?month=2026-11&includeExcluded=true",
    );
    expect(
      transactionsApiPath({ kind: "range", from: date("2026-10-16"), to: date("2026-11-15") }),
    ).toBe("/api/transactions?from=2026-10-16&to=2026-11-15&includeExcluded=true");
  });
});

describe("filterRows", () => {
  const rows = [
    row("salary", { amount: 300_000, categoryMajor: "収入", categoryMinor: "給与" }),
    row("lunch", { description: "Lunch at CAFE" }),
    row("refund", { amount: 500 }),
    row("pay-card", { amount: -30_000, isTransfer: true, excluded: true, categoryMinor: null }),
    row("hidden", { excluded: true }),
    row("suica", { type: "emoney" }),
  ];
  const ids = (filters: Partial<typeof NO_FILTERS>) =>
    filterRows(rows, { ...NO_FILTERS, ...filters }).map((kept) => kept.externalId);

  it("hides a 計算対象外 row unless asked, but never a transfer", () => {
    expect(ids({})).toEqual(["salary", "lunch", "refund", "pay-card", "suica"]);
    expect(ids({ includeExcluded: true })).toContain("hidden");
  });

  it("narrows by kind as the API does", () => {
    expect(ids({ kind: "income" })).toEqual(["salary", "refund"]);
    expect(ids({ kind: "expense" })).toEqual(["lunch", "suica"]);
    expect(ids({ kind: "transfer" })).toEqual(["pay-card"]);
  });

  it("narrows by account, category, minor and part of the description", () => {
    expect(ids({ account: "emoney-1" })).toEqual(["suica"]);
    expect(ids({ category: "収入", minor: { name: "給与" } })).toEqual(["salary"]);
    expect(ids({ category: "食費", minor: { name: "給与" } })).toEqual([]);
    expect(ids({ minor: { name: null } })).toEqual(["pay-card"]);
    expect(ids({ q: "  cafe " })).toEqual(["lunch"]);
  });

  it("keeps only the rows the totals count, or only the rows named", () => {
    expect(ids({ counted: true, includeExcluded: true })).toEqual(["salary", "lunch", "refund"]);
    expect(
      filterRows([...rows, row("repaid", { amount: 30_000, isTransfer: true, excluded: true })], {
        ...NO_FILTERS,
        billed: true,
      }).map((kept) => kept.externalId),
    ).toEqual(["salary", "lunch", "refund", "pay-card", "suica"]);
    expect(ids({ ids: ["refund", "pay-card", "gone"] })).toEqual(["refund", "pay-card"]);
  });
});

describe("totalsOf", () => {
  it("counts the income and expense of bank, card and securities rows only", () => {
    const totals = totalsOf([
      row("salary", { amount: 300_000 }),
      row("lunch", { amount: -1_200, type: "card" }),
      row("refund", { amount: 200, type: "card" }),
      row("dividend", { amount: 5_000, type: "securities" }),
      row("pay-card", { amount: -30_000, isTransfer: true }),
      row("hidden", { amount: -9_999, excluded: true }),
      row("suica", { amount: -800, type: "emoney" }),
    ]);
    expect(totals).toEqual({ income: 305_200, expense: 1_200, net: 304_000 });
  });
});

describe("byDay", () => {
  it("keeps the API's newest-first order, one group per date", () => {
    const days = byDay([
      row("a", { date: "2026-11-12" }),
      row("b", { date: "2026-11-12" }),
      row("c", { date: "2026-11-03" }),
    ]);
    expect(days.map((day) => [day.date, day.rows.map((kept) => kept.externalId)])).toEqual([
      ["2026-11-12", ["a", "b"]],
      ["2026-11-03", ["c"]],
    ]);
  });
});

describe("the filter options", () => {
  const rows = [
    row("suica", { type: "emoney" }),
    row("card", { type: "card", categoryMajor: "日用品", categoryMinor: "ドラッグストア" }),
    row("bank", { type: "bank", categoryMinor: "外食" }),
    row("bank-2", { type: "bank" }),
    row("move", { type: "bank", categoryMajor: "振替", categoryMinor: null, isTransfer: true }),
    row("move-2", { type: "bank", categoryMajor: "振替", categoryMinor: null, isTransfer: true }),
  ];

  it("lists banks, cards and securities before the other kinds", () => {
    expect(
      accountGroups(rows).map((group) => [group.label, group.accounts.map((a) => a.name)]),
    ).toEqual([
      ["銀行", ["bank 1"]],
      ["カード", ["card 1"]],
      ["電子マネー", ["emoney 1"]],
    ]);
  });

  it("lists each major with its minors, the most used first", () => {
    expect(categoryOptions(rows)).toEqual([
      { major: "食費", minors: ["外食", "食料品"] },
      { major: "振替", minors: [null] },
      { major: "日用品", minors: ["ドラッグストア"] },
    ]);
  });
});
