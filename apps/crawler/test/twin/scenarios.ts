import type { Scenario, Transaction } from "./scenario.ts";

// Three days of one user. Day 1 is a Thursday.
//
// - ツイン銀行 pays オートローン (自動車ローン) on 末日: 9/30, then 10/31, a
//   Saturday, which posts on Monday 11/2, then 11/30.
// - ツイン銀行 pays 水道料金 (水道代) on the 15th: 9/15, 10/15, then 11/15, a
//   Sunday, which posts on Monday 11/16. The amount varies each month.
// - ツインカードA reads 未定 and is billed by rule (closing on the 15th,
//   withdrawn on the 10th of the next month), from its own spending. One
//   expense and one refund on it are 計算対象外 and must not count. It also
//   pays a fund 積立, a transfer whose other side is 未設定, which it bills.
// - ツインカードB has a scraped withdrawal and no rule. The bank paid it by
//   transfer, which makes the bank its settlement bank. On the card's side the
//   transfer is an unsigned inflow.
// - Every transfer is 計算対象外, as on the live site, and one has its other
//   side 未設定.
// - The 家計 group, selected at the start, shows only the bank.
// - ツイン証券 holds cash, a fund and a stock.
// - The salary, over 100,000, is the one income.
// - ツイン銀行 has one 計算対象外 expense, and one incoming transfer whose
//   other side is 未設定.
// - ツイン電子マネー, charged from the bank, has its own spending. Neither
//   counts in any total or forecast.

export const LOGIN = { email: "twin@example.com", password: "twin-password", totp: "123456" };

const accounts = [
  { id: "bank-1", name: "ツイン銀行", category: "銀行" },
  { id: "card-a", name: "ツインカードA", category: "カード" },
  { id: "card-b", name: "ツインカードB", category: "カード" },
  { id: "sec-1", name: "ツイン証券", category: "証券" },
  { id: "point-1", name: "ツインポイント", category: "ポイント" },
  { id: "emoney-1", name: "ツイン電子マネー", category: "電子マネー・プリペイド" },
];

const loan = (id: string, date: string): Transaction => ({
  id,
  accountId: "bank-1",
  date,
  amount: -35_000,
  description: "オートローン",
  kind: "spending",
  major: "自動車",
  minor: "自動車ローン",
});

const waterBill = (id: string, date: string, amount: number): Transaction => ({
  id,
  accountId: "bank-1",
  date,
  amount,
  description: "水道料金",
  kind: "spending",
  major: "水道・光熱費",
  minor: "水道代",
});

const transactions: Transaction[] = [
  loan("loan-09", "2026-09-30"),
  loan("loan-10", "2026-11-02"),
  loan("loan-11", "2026-11-30"),
  waterBill("water-09", "2026-09-15", -2_233),
  waterBill("water-10", "2026-10-15", -3_300),
  waterBill("water-11", "2026-11-16", -2_810),
  {
    id: "salary-11",
    accountId: "bank-1",
    date: "2026-11-25",
    amount: 300_000,
    description: "給与",
    kind: "spending",
    major: "収入",
    minor: "給与",
  },
  {
    id: "pay-a-10",
    accountId: "bank-1",
    date: "2026-10-27",
    amount: -12_000,
    description: "口座振替 カードA",
    kind: "transfer",
    counterpartId: "card-a",
  },
  {
    id: "pay-b-11",
    accountId: "bank-1",
    date: "2026-11-27",
    amount: -40_000,
    description: "口座振替 カードB",
    kind: "transfer",
    counterpartId: "card-b",
  },
  {
    id: "paid-b-11",
    accountId: "card-b",
    date: "2026-11-27",
    amount: 40_000,
    description: "お支払い",
    kind: "transfer",
    counterpartId: "bank-1",
  },
  {
    id: "atm-12",
    accountId: "bank-1",
    date: "2026-12-01",
    amount: -10_000,
    description: "ATM",
    kind: "transfer",
    counterpartId: null,
  },
  ...(
    [
      ["a-1020", "2026-10-20", -3_000, "食費", "食料品", false],
      ["a-1105", "2026-11-05", -7_000, "日用品", "ドラッグストア", false],
      ["a-1110", "2026-11-10", -9_999, "交際費", "飲み会", true],
      ["a-1120", "2026-11-20", -5_000, "食費", "外食", false],
      ["a-1121", "2026-11-21", 500, "未分類", "未分類", true],
      ["a-1125", "2026-11-25", 1_000, "食費", "外食", false],
      ["a-1201", "2026-12-01", -2_000, "交通費", "電車", false],
    ] as const
  ).map(([id, date, amount, major, minor, excluded]): Transaction => ({
    id,
    accountId: "card-a",
    date,
    amount,
    description: amount < 0 ? "買い物" : "返品",
    kind: "spending",
    major,
    minor,
    excluded,
  })),
  {
    id: "fund-a-11",
    accountId: "card-a",
    date: "2026-11-04",
    amount: -4_000,
    description: "投信積立サービス(翌月買付分)",
    kind: "transfer",
    counterpartId: null,
  },
  {
    id: "b-1112",
    accountId: "card-b",
    date: "2026-11-12",
    amount: -25_000,
    description: "買い物",
    kind: "spending",
    major: "趣味・娯楽",
    minor: "旅行",
  },
  {
    id: "bank-ex-11",
    accountId: "bank-1",
    date: "2026-11-10",
    amount: -20_000,
    description: "立替",
    kind: "spending",
    major: "交際費",
    minor: "飲み会",
    excluded: true,
  },
  {
    id: "in-11",
    accountId: "bank-1",
    date: "2026-11-20",
    amount: 5_000,
    description: "振込 ツイン",
    kind: "transfer",
    counterpartId: null,
  },
  {
    id: "charge-11",
    accountId: "bank-1",
    date: "2026-11-18",
    amount: -3_000,
    description: "チャージ",
    kind: "transfer",
    counterpartId: "emoney-1",
  },
  {
    id: "charged-11",
    accountId: "emoney-1",
    date: "2026-11-18",
    amount: 3_000,
    description: "チャージ",
    kind: "transfer",
    counterpartId: "bank-1",
  },
  {
    id: "em-1119",
    accountId: "emoney-1",
    date: "2026-11-19",
    amount: -480,
    description: "コンビニ",
    kind: "spending",
    major: "食費",
    minor: "食料品",
  },
  // Gone on day 2.
  {
    id: "em-1202",
    accountId: "emoney-1",
    date: "2026-12-02",
    amount: -300,
    description: "自販機",
    kind: "spending",
    major: "食費",
    minor: "食料品",
  },
];

const CATEGORIES = ["預金・現金", "投資信託"];

export const day1: Scenario = {
  today: "2026-12-03",
  login: LOGIN,
  groups: [{ id: "g1", name: "家計", accountIds: ["bank-1"] }],
  accounts,
  deposits: [
    { accountId: "bank-1", name: "普通預金", balance: 500_000 },
    { accountId: "sec-1", name: "預り金", balance: 30_000 },
  ],
  holdings: [
    {
      kind: "投資信託",
      accountId: "sec-1",
      name: "ツイン世界株ファンド",
      quantity: 200_000,
      value: 300_000,
      dailyChange: 2_000,
      gain: 50_000,
    },
    {
      kind: "株式",
      accountId: "sec-1",
      code: "9999",
      name: "ツイン商事",
      quantity: 100,
      value: 120_000,
      dailyChange: -1_500,
      gain: -30_000,
    },
  ],
  transactions,
  cards: { "card-a": "未定", "card-b": { amount: 25_000, date: "2026-12-28" } },
  liabilities: [
    {
      category: "自動車ローン",
      name: "オートローン",
      institution: "ツイン銀行",
      amount: 1_200_000,
    },
    {
      category: "クレジットカード利用残高",
      name: "ご利用残高",
      institution: "ツインカードA",
      amount: 6_000,
    },
    {
      category: "クレジットカード利用残高",
      name: "ご利用残高",
      institution: "ツインカードB",
      amount: 25_000,
    },
  ],
  history: {
    categories: CATEGORIES,
    rows: [
      // Listed before the month is over; the crawler leaves it out.
      { date: "2026-12-31", monthEnd: true, amounts: [530_000, 300_000] },
      { date: "2026-12-03", monthEnd: false, amounts: [530_000, 300_000] },
      { date: "2026-12-02", monthEnd: false, amounts: [525_000, 299_000] },
      { date: "2026-11-30", monthEnd: true, amounts: [510_000, 290_000] },
      { date: "2026-10-31", monthEnd: true, amounts: [480_000, 280_000] },
    ],
  },
};

// Friday: everything owed is paid off, the user files the train fare under
// 食費 instead, and the e-money's 自販機 is gone from MoneyForward.
export const day2: Scenario = {
  ...day1,
  today: "2026-12-04",
  transactions: day1.transactions.flatMap((row) =>
    row.id === "em-1202"
      ? []
      : row.id === "a-1201" && row.kind === "spending"
        ? [{ ...row, major: "食費", minor: "外食" }]
        : [row],
  ),
  liabilities: [],
  history: {
    categories: CATEGORIES,
    rows: [
      { date: "2026-12-31", monthEnd: true, amounts: [532_000, 301_000] },
      { date: "2026-12-04", monthEnd: false, amounts: [532_000, 301_000] },
      ...day1.history.rows.slice(1),
    ],
  },
};

// Monday: the ME session has expired; the ID session has not. ツインカードB's
// withdrawal is gone from its page, as when the issuer takes it back. The
// user marks カードB's travel 計算対象外. September's water bill is gone too,
// in a month the day's run does not read.
export const day3: Scenario = {
  ...day2,
  today: "2026-12-07",
  transactions: day2.transactions.flatMap((row) =>
    row.id === "water-09"
      ? []
      : row.id === "b-1112" && row.kind === "spending"
        ? [{ ...row, excluded: true }]
        : [row],
  ),
  cards: { "card-a": "未定" },
  liabilities: [
    {
      category: "クレジットカード利用残高",
      name: "ご利用残高",
      institution: "ツインカードA",
      amount: 3_000,
    },
  ],
  history: {
    categories: CATEGORIES,
    rows: [
      { date: "2026-12-31", monthEnd: true, amounts: [540_000, 305_000] },
      { date: "2026-12-07", monthEnd: false, amounts: [540_000, 305_000] },
      ...day2.history.rows.slice(1),
    ],
  },
};
