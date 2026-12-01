import { and, eq, like, sql } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { transactions } from "../schema.ts";
import { yenSchema, type MonthlySummary, type YearMonth } from "../types.ts";

export async function getMonthlySummary(db: Db, month: YearMonth): Promise<MonthlySummary> {
  const amountSum = sql<number>`sum(${transactions.amount})`;
  const rows = await db
    .select({
      categoryMajor: transactions.categoryMajor,
      income: sql<number>`sum(max(${transactions.amount}, 0))`,
      expense: sql<number>`sum(max(-${transactions.amount}, 0))`,
      amount: amountSum,
    })
    .from(transactions)
    .where(and(eq(transactions.isTransfer, false), like(transactions.date, `${month}-%`)))
    .groupBy(transactions.categoryMajor)
    .orderBy(amountSum);

  const income = rows.reduce((total, row) => total + row.income, 0);
  const expense = rows.reduce((total, row) => total + row.expense, 0);
  return {
    month,
    income: v.parse(yenSchema, income),
    expense: v.parse(yenSchema, expense),
    net: v.parse(yenSchema, income - expense),
    byCategory: rows.map((row) => ({
      categoryMajor: row.categoryMajor,
      amount: v.parse(yenSchema, row.amount),
    })),
  };
}
