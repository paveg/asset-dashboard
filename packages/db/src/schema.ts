import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { ACCOUNT_TYPES, type IsoDate, type Yen } from "./types.ts";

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
