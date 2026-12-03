import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildScrapeResult, type RawPages } from "../src/moneyforward/build.ts";
import {
  PageShapeError,
  parseAssetHistory,
  parseCardWithdrawals,
  parseCashFlowPage,
  parseYen,
} from "../src/moneyforward/parse.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/synthetic/${name}`, import.meta.url), "utf8");

const pages: RawPages = {
  home: fixture("home.html"),
  portfolio: fixture("portfolio.html"),
  history: fixture("history.html"),
  cashFlowMonths: [
    fixture("cash-flow-2026-11.html"),
    fixture("cash-flow-2026-01-custom-start.html"),
  ],
  cardDetails: [{ mfId: "cardCCC333", html: fixture("card-detail.html") }],
};
const FETCHED_AT = "2026-12-01T21:30:00.000Z";

describe("buildScrapeResult", () => {
  const { result, skipped } = buildScrapeResult(pages, FETCHED_AT);

  it("keeps bank, card and securities accounts and skips other categories", () => {
    expect(result.accounts).toEqual([
      { externalId: "mf-bankAAA111", name: "テスト銀行", institution: "テスト銀行", type: "bank" },
      {
        externalId: "mf-bankBBB222",
        name: "ネットテスト銀行",
        institution: "ネットテスト銀行",
        type: "bank",
      },
      {
        externalId: "mf-cardCCC333",
        name: "テストカード",
        institution: "テストカード",
        type: "card",
      },
      {
        externalId: "mf-secDDD444",
        name: "テスト証券",
        institution: "テスト証券",
        type: "securities",
      },
    ]);
    expect(skipped.accountsByCategory).toEqual({ ポイント: 1 });
  });

  it("signs amounts, links transfers to their other side and skips excluded rows and unknown accounts", () => {
    expect(result.transactions).toEqual([
      {
        externalId: "mf-tx1001",
        accountExternalId: "mf-bankAAA111",
        date: "2026-11-25",
        amount: 320_000,
        categoryMajor: "収入",
        categoryMinor: "給与",
        description: "給与 テスト株式会社",
        isTransfer: false,
        counterpartAccountExternalId: null,
      },
      {
        externalId: "mf-tx1002",
        accountExternalId: "mf-cardCCC333",
        date: "2026-11-09",
        amount: -1_650,
        categoryMajor: "食費",
        categoryMinor: "カフェ",
        description: "テストカフェ",
        isTransfer: false,
        counterpartAccountExternalId: null,
      },
      {
        externalId: "mf-tx1003",
        accountExternalId: "mf-bankAAA111",
        date: "2026-11-26",
        amount: -50_000,
        categoryMajor: "振替",
        categoryMinor: null,
        description: "テスト証券へ振替",
        isTransfer: true,
        counterpartAccountExternalId: "mf-secDDD444",
      },
      {
        externalId: "mf-tx1006",
        accountExternalId: "mf-bankAAA111",
        date: "2026-11-27",
        amount: -42_000,
        categoryMajor: "振替",
        categoryMinor: null,
        description: "口座振替 テストカード",
        isTransfer: true,
        counterpartAccountExternalId: "mf-cardCCC333",
      },
      {
        externalId: "mf-tx1007",
        accountExternalId: "mf-bankBBB222",
        date: "2026-11-30",
        amount: 10_000,
        categoryMajor: "振替",
        categoryMinor: null,
        description: "振込",
        isTransfer: true,
        counterpartAccountExternalId: null,
      },
      {
        externalId: "mf-tx2001",
        accountExternalId: "mf-cardCCC333",
        date: "2025-12-28",
        amount: -8_800,
        categoryMajor: "日用品",
        categoryMinor: "日用品",
        description: "年末の買い物",
        isTransfer: false,
        counterpartAccountExternalId: null,
      },
      {
        externalId: "mf-tx2002",
        accountExternalId: "mf-cardCCC333",
        date: "2026-01-05",
        amount: -2_200,
        categoryMajor: "食費",
        categoryMinor: "食料品",
        description: "年始の買い物",
        isTransfer: false,
        counterpartAccountExternalId: null,
      },
    ]);
    expect(skipped.excludedTransactions).toBe(1);
    expect(skipped.transactionsOfUnknownAccounts).toBe(1);
  });

  it("sums each account's portfolio rows by category on the JST date of the scrape", () => {
    expect(result.snapshots).toEqual([
      {
        accountExternalId: "mf-bankAAA111",
        category: "預金・現金",
        amount: 588_600,
        date: "2026-12-02",
      },
      {
        accountExternalId: "mf-bankBBB222",
        category: "預金・現金",
        amount: 631_400,
        date: "2026-12-02",
      },
      {
        accountExternalId: "mf-secDDD444",
        category: "預金・現金",
        amount: 12_345,
        date: "2026-12-02",
      },
      {
        accountExternalId: "mf-secDDD444",
        category: "株式(現物)",
        amount: 235_000,
        date: "2026-12-02",
      },
      {
        accountExternalId: "mf-secDDD444",
        category: "投資信託",
        amount: 1_353_000,
        date: "2026-12-02",
      },
    ]);
    expect(skipped.assetRowsOfUnknownAccounts).toBe(1);
  });

  it("derives cost from the unrealized gain and merges a fund held twice", () => {
    expect(result.holdings).toEqual([
      {
        externalId: "mf-secDDD444-株式-7203",
        accountExternalId: "mf-secDDD444",
        name: "テスト自動車",
        kind: "株式",
      },
      {
        externalId: "mf-secDDD444-投資信託-テスト全世界株式インデックス",
        accountExternalId: "mf-secDDD444",
        name: "テスト全世界株式インデックス",
        kind: "投資信託",
      },
      {
        externalId: "mf-secDDD444-投資信託-テスト先進国債券インデックス",
        accountExternalId: "mf-secDDD444",
        name: "テスト先進国債券インデックス",
        kind: "投資信託",
      },
    ]);
    expect(result.holdingSnapshots).toEqual([
      {
        holdingExternalId: "mf-secDDD444-株式-7203",
        date: "2026-12-02",
        value: 235_000,
        cost: 210_000,
        dailyChange: 1_200,
      },
      {
        holdingExternalId: "mf-secDDD444-投資信託-テスト全世界株式インデックス",
        date: "2026-12-02",
        value: 1_200_000,
        cost: 1_000_000,
        dailyChange: -4_280,
      },
      {
        holdingExternalId: "mf-secDDD444-投資信託-テスト先進国債券インデックス",
        date: "2026-12-02",
        value: 153_000,
        cost: 150_000,
        dailyChange: null,
      },
    ]);
  });

  it("keeps one asset history row per date and category, the daily one over the month end", () => {
    const dates = [...new Set(result.assetHistory.map((row) => row.date))];
    expect(dates).toEqual([
      "2026-12-02",
      "2026-12-01",
      "2026-11-30",
      "2026-11-01",
      "2026-10-31",
      "2014-02-28",
      "2013-11-30",
    ]);
    expect(result.assetHistory.filter((row) => row.date === "2026-11-30")).toEqual([
      { date: "2026-11-30", category: "預金・現金", amount: 1_200_000 },
      { date: "2026-11-30", category: "株式(現物)", amount: 390_000 },
      { date: "2026-11-30", category: "投資信託", amount: 980_000 },
      { date: "2026-11-30", category: "暗号資産", amount: 28_600 },
      { date: "2026-11-30", category: "ポイント", amount: 1_400 },
    ]);
    expect(skipped.historyDatesAfterToday).toBe(0);
  });

  it("leaves out asset history dates after the JST date of the scrape", () => {
    const early = buildScrapeResult(pages, "2026-11-30T16:00:00.000Z");
    expect(early.result.assetHistory.map((row) => row.date)).not.toContain("2026-12-02");
    expect(early.result.assetHistory.map((row) => row.date)).toContain("2026-12-01");
    expect(early.skipped.historyDatesAfterToday).toBe(1);
  });

  it("reads the card's next withdrawal and bills it to the month before", () => {
    expect(result.cardWithdrawals).toEqual([
      {
        cardAccountExternalId: "mf-cardCCC333",
        statementMonth: "2026-11",
        date: "2026-12-10",
        amount: 42_000,
        confirmed: true,
      },
    ]);
  });
});

const section = (body: string) => `<section>${body}</section>`;

describe("parseCardWithdrawals", () => {
  it("prefers the statement month the page names", () => {
    expect(
      parseCardWithdrawals(
        section(
          '<h1 class="heading-small">引き落とし予定額：9,800円</h1><p>2026年10月利用分 2026/12/04</p>',
        ),
      ),
    ).toEqual([{ statementMonth: "2026-10", date: "2026-12-04", amount: 9_800, confirmed: true }]);
  });

  it("marks an amount the page calls 未確定 as unconfirmed", () => {
    expect(
      parseCardWithdrawals(
        section(
          '<h1 class="heading-small">引き落とし予定額：１２，０００円</h1><p>未確定 2027/01/10</p>',
        ),
      ),
    ).toEqual([
      { statementMonth: "2026-12", date: "2027-01-10", amount: 12_000, confirmed: false },
    ]);
  });

  it("returns nothing when the amount is 未定 or no date is shown", () => {
    expect(
      parseCardWithdrawals(
        section('<h1 class="heading-small">引き落とし予定額：未定</h1><p>2026/12/10</p>'),
      ),
    ).toEqual([]);
    expect(
      parseCardWithdrawals(section('<h1 class="heading-small">引き落とし予定額：5,000円</h1>')),
    ).toEqual([]);
  });
});

describe("parseYen", () => {
  it.each([
    ["1,234円", 1_234],
    ["-1,234", -1_234],
    ["−1,234円", -1_234],
    ["▲500", -500],
    ["+¥2,000", 2_000],
    ["-50,000(振替)", -50_000],
    ["１２，０００円", 12_000],
    ["-", null],
    ["未定", null],
    ["", null],
  ])("reads %j as %j", (text, expected) => {
    expect(parseYen(text)).toBe(expected);
  });
});

describe("parseCashFlowPage", () => {
  it("rejects a page without the transaction table", () => {
    expect(() =>
      parseCashFlowPage('<div class="fc-header-title"><h2>2026年11月</h2></div>'),
    ).toThrow(PageShapeError);
  });

  it("reads a transfer's other side and leaves 未設定 unnamed", () => {
    const rows = parseCashFlowPage(fixture("cash-flow-2026-11.html")).transactions;

    expect(
      rows.map(({ mfId, accountName, counterpartName }) => ({
        mfId,
        accountName,
        counterpartName,
      })),
    ).toMatchObject([
      { mfId: "tx1001", accountName: "テスト銀行", counterpartName: null },
      {},
      { mfId: "tx1003", accountName: "テスト銀行", counterpartName: "テスト証券" },
      {},
      {},
      { mfId: "tx1006", accountName: "テスト銀行", counterpartName: "テストカード" },
      { mfId: "tx1007", accountName: "ネットテスト銀行", counterpartName: null },
    ]);
  });

  it("rejects a row whose amount it cannot read", () => {
    const html = fixture("cash-flow-2026-11.html").replace("320,000", "三十二万");
    expect(() => parseCashFlowPage(html)).toThrow(PageShapeError);
  });
});

function historyPage(rows: string, headers = ["日付", "合計", "預金・現金", "投資信託", "詳細"]) {
  return `<table class="table table-bordered"><thead><tr>${headers
    .map((header) => `<th>${header}</th>`)
    .join("")}</tr></thead><tbody>${rows}</tbody></table>`;
}

describe("parseAssetHistory", () => {
  it("reads the categories from the header and both date shapes", () => {
    expect(
      parseAssetHistory(
        historyPage(
          "<tr><th>2026-12-03</th><td>1,500円</td><td>1,000円</td><td>500円</td><td><a>詳細</a></td></tr>" +
            "<tr><th>2024-02月末</th><td>-200円</td><td>▲300円</td><td>100円</td><td><a>詳細</a></td></tr>",
        ),
      ),
    ).toEqual([
      {
        date: "2026-12-03",
        categories: [
          { category: "預金・現金", amount: 1_000 },
          { category: "投資信託", amount: 500 },
        ],
      },
      {
        date: "2024-02-29",
        categories: [
          { category: "預金・現金", amount: -300 },
          { category: "投資信託", amount: 100 },
        ],
      },
    ]);
  });

  it.each([
    ["no history table", "<table class='table'></table>"],
    ["a header without 合計", historyPage("", ["日付", "預金・現金", "詳細"])],
    [
      "an unreadable date",
      historyPage("<tr><th>12/03</th><td>0円</td><td>0円</td><td>0円</td><td></td></tr>"),
    ],
    [
      "an unreadable amount",
      historyPage("<tr><th>2026-12-03</th><td>0円</td><td>-</td><td>0円</td><td></td></tr>"),
    ],
    [
      "categories that miss the total",
      historyPage(
        "<tr><th>2026-12-03</th><td>1,000円</td><td>900円</td><td>0円</td><td></td></tr>",
      ),
    ],
  ])("throws PageShapeError on %s", (_, html) => {
    expect(() => parseAssetHistory(html)).toThrow(PageShapeError);
  });
});
