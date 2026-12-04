import { sql } from "drizzle-orm";
import {
  check,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type SQLiteColumn,
} from "drizzle-orm/sqlite-core";
import {
  ACCOUNT_TYPES,
  type IsoDate,
  type LiabilityItem,
  type WithdrawalMonthOffset,
  type YearMonth,
  type Yen,
} from "./types.ts";

// Scraped tables. saveScrapeResult is their only writer.

export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey(),
  externalId: text("external_id").notNull().unique(),
  name: text("name").notNull(),
  institution: text("institution").notNull(),
  type: text("type", { enum: ACCOUNT_TYPES }).notNull(),
});

export const transactions = sqliteTable("transactions", {
  id: integer("id").primaryKey(),
  externalId: text("external_id").notNull().unique(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  date: text("date").$type<IsoDate>().notNull(),
  amount: integer("amount").$type<Yen>().notNull(),
  categoryMajor: text("category_major").notNull(),
  categoryMinor: text("category_minor"),
  description: text("description").notNull(),
  isTransfer: integer("is_transfer", { mode: "boolean" }).notNull(),
  // MoneyForward's 計算対象外.
  excluded: integer("excluded", { mode: "boolean" }).notNull().default(false),
  // The other side of a transfer, when the source names a known account.
  counterpartAccountId: integer("counterpart_account_id").references(() => accounts.id),
  // When a run first read the row's month without it: gone from
  // MoneyForward, or re-dated into a month not read since. Null while
  // MoneyForward lists it. A row with a value is in neither the 明細 list nor
  // any figure, and a run that lists it again clears the value.
  missingSince: text("missing_since"),
});

export const assetSnapshots = sqliteTable(
  "asset_snapshots",
  {
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id),
    date: text("date").$type<IsoDate>().notNull(),
    category: text("category").notNull(),
    amount: integer("amount").$type<Yen>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.date, table.category] })],
);

export const holdings = sqliteTable("holdings", {
  id: integer("id").primaryKey(),
  externalId: text("external_id").notNull().unique(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
});

export const holdingSnapshots = sqliteTable(
  "holding_snapshots",
  {
    holdingId: integer("holding_id")
      .notNull()
      .references(() => holdings.id),
    date: text("date").$type<IsoDate>().notNull(),
    value: integer("value").$type<Yen>().notNull(),
    cost: integer("cost").$type<Yen>().notNull(),
    dailyChange: integer("daily_change").$type<Yen>(),
  },
  (table) => [primaryKey({ columns: [table.holdingId, table.date] })],
);

// One withdrawal per card billing statement. statementMonth names the
// statement ("11月利用分" is 2026-11). Its date, amount, and confirmed flag
// change between scrapes. amount is the positive sum to be withdrawn.
export const cardWithdrawals = sqliteTable(
  "card_withdrawals",
  {
    cardAccountId: integer("card_account_id")
      .notNull()
      .references(() => accounts.id),
    statementMonth: text("statement_month").$type<YearMonth>().notNull(),
    date: text("date").$type<IsoDate>().notNull(),
    amount: integer("amount").$type<Yen>().notNull(),
    confirmed: integer("confirmed", { mode: "boolean" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.cardAccountId, table.statementMonth] })],
);

// MoneyForward's own total of each asset category (預金・現金, 投資信託, ...)
// on a date, as its asset history page lists them. Unlike asset_snapshots it
// reaches back before the crawler's first run.
export const assetHistory = sqliteTable(
  "asset_history",
  {
    date: text("date").$type<IsoDate>().notNull(),
    category: text("category").notNull(),
    amount: integer("amount").$type<Yen>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.date, table.category] })],
);

// The liability list MoneyForward showed on a date (card balances, loans),
// whole, in page order. The page shows only the present, so the crawler stores
// one list per run date and the history starts with the first run. A list with
// no items says nothing was owed that day.
export const liabilitySnapshots = sqliteTable("liability_snapshots", {
  date: text("date").$type<IsoDate>().primaryKey(),
  items: text("items", { mode: "json" }).$type<LiabilityItem[]>().notNull(),
});

// Each day whose 明細 a run read whole on MoneyForward's /cf, and when it
// last did: the result's fetchedAt, as a UTC instant, so a later read sorts
// last. A day without a row was never read, or not since this table began.
export const cashFlowReads = sqliteTable("cash_flow_reads", {
  date: text("date").$type<IsoDate>().primaryKey(),
  fetchedAt: text("fetched_at").notNull(),
});

// User config tables. The config routes are their only writer.

// How a card settles: the bank it withdraws from and, once set, its billing
// rule. The three rule columns are all set or all null.
export const cardSettlementAccounts = sqliteTable(
  "card_settlement_accounts",
  {
    cardAccountId: integer("card_account_id")
      .primaryKey()
      .references(() => accounts.id),
    bankAccountId: integer("bank_account_id")
      .notNull()
      .references(() => accounts.id),
    closingDay: integer("closing_day"),
    withdrawalDay: integer("withdrawal_day"),
    withdrawalMonthOffset: integer("withdrawal_month_offset").$type<WithdrawalMonthOffset>(),
  },
  // Bare column names: drizzle-kit qualifies interpolated columns with the
  // temporary table name it uses to rebuild the table. The second branch
  // tests for null itself, because a check that evaluates to null passes.
  () => [
    check(
      "card_settlement_accounts_billing_rule",
      sql`(closing_day is null and withdrawal_day is null and withdrawal_month_offset is null) or (closing_day is not null and withdrawal_day is not null and withdrawal_month_offset is not null and closing_day between 1 and 31 and withdrawal_day between 1 and 31 and withdrawal_month_offset in (1, 2))`,
    ),
  ],
);

export const recurringFlows = sqliteTable("recurring_flows", {
  id: integer("id").primaryKey(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  dayOfMonth: integer("day_of_month").notNull(),
  amount: integer("amount").$type<Yen>().notNull(),
  description: text("description").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
});

export const manualFlows = sqliteTable("manual_flows", {
  id: integer("id").primaryKey(),
  accountId: integer("account_id")
    .notNull()
    .references(() => accounts.id),
  date: text("date").$type<IsoDate>().notNull(),
  amount: integer("amount").$type<Yen>().notNull(),
  description: text("description").notNull(),
});

// A null accountId is the floor for the total of all banks. The unique index
// on floorScopeKey maps the total to 0 and an account to its id, so the total
// and each account hold at most one floor. The key uses CASE because
// drizzle-kit splits index expressions on commas, which breaks coalesce().
export const balanceFloors = sqliteTable(
  "balance_floors",
  {
    accountId: integer("account_id").references(() => accounts.id),
    floor: integer("floor").$type<Yen>().notNull(),
  },
  (table) => [uniqueIndex("balance_floors_scope_unique").on(floorScopeKey(table.accountId))],
);

export function floorScopeKey(accountId: SQLiteColumn) {
  return sql`case when ${accountId} is null then 0 else ${accountId} end`;
}
