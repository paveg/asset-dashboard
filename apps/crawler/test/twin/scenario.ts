// What the fake MoneyForward shows one user on one day, as plain data. The
// pages render it into the markup of real MoneyForward pages
// (test/fixtures/twin), so a test states the money and the twin decides how
// MoneyForward would show it.

// category is the heading MoneyForward lists the account under on its top
// page: 銀行, カード, 証券, or one the crawler skips, such as ポイント.
export type Account = { id: string; name: string; category: string };

export type Transaction = {
  id: string;
  accountId: string;
  date: string;
  // Money leaving the account is negative.
  amount: number;
  description: string;
} & (
  | { kind: "spending"; major: string; minor: string; excluded?: boolean }
  // counterpartId is the other account, or null while it is 未設定.
  // MoneyForward leaves every transfer out of its totals (計算対象外).
  | { kind: "transfer"; counterpartId: string | null }
);

// A card's next withdrawal, or 未定 before the issuer has billed it.
export type CardWithdrawal = { amount: number; date: string } | "未定";

// A security held on a 証券 account, as /bs/portfolio lists it. gain is the
// value less what it cost.
export type Holding = {
  accountId: string;
  name: string;
  quantity: number;
  value: number;
  dailyChange: number;
  gain: number;
} & ({ kind: "株式"; code: string } | { kind: "投資信託" });

export type Liability = { category: string; name: string; institution: string; amount: number };

// One row of /bs/history. amounts follow Scenario.history.categories.
export type HistoryRow = { date: string; monthEnd: boolean; amounts: number[] };

export type Scenario = {
  today: string;
  login: { email: string; password: string; totp: string };
  // MoneyForward's グループ, which limit the accounts its pages show.
  groups: { id: string; name: string; accountIds: string[] }[];
  accounts: Account[];
  // The 預金・現金 rows of /bs/portfolio: an account's balance by kind.
  deposits: { accountId: string; name: string; balance: number }[];
  holdings: Holding[];
  transactions: Transaction[];
  // By card account id. A card left out reads 未定.
  cards: Record<string, CardWithdrawal>;
  liabilities: Liability[];
  // Rows newest first, as the page lists them.
  history: { categories: string[]; rows: HistoryRow[] };
};

// What MoneyForward remembers for the user between requests.
export type TwinState = {
  // The selected グループ, "0" for none.
  group: string;
  // The month /cf opens on: the one last viewed.
  cashFlowMonth: string;
};
