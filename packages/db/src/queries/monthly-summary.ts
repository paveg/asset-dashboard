import { and, eq, gte, like, lte, sql } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { addMonths, dayInMonth, monthsBetween } from "../domain/calendar.ts";
import { INCOME_MAJOR } from "../domain/income.ts";
import { accounts, transactions } from "../schema.ts";
import { yenSchema, type CashflowMonth, type MonthlySummary, type YearMonth } from "../types.ts";
import { countedTransaction, isCountedAccountType } from "./counted.ts";

// The rules every income and expense figure shares. Transfers between
// accounts are neither, and each transaction counts as income when it brings
// money in and as expense when it takes money out.
const counted = and(
  countedTransaction,
  eq(transactions.isTransfer, false),
  isCountedAccountType(accounts.type),
);
const incomeSum = sql<number>`sum(max(${transactions.amount}, 0))`;
const expenseSum = sql<number>`sum(max(-${transactions.amount}, 0))`;
const amountSum = sql<number>`sum(${transactions.amount})`;

// A category is a major, except that 収入 splits into its minors, so the
// rows partition the month's transactions and their amounts add up to net.
const categoryMinor = sql<
  string | null
>`case when ${transactions.categoryMajor} = ${INCOME_MAJOR} then ${transactions.categoryMinor} end`;

export async function getMonthlySummary(db: Db, month: YearMonth): Promise<MonthlySummary> {
  const rows = await db
    .select({
      categoryMajor: transactions.categoryMajor,
      categoryMinor,
      income: incomeSum,
      expense: expenseSum,
      amount: amountSum,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(and(counted, like(transactions.date, `${month}-%`)))
    .groupBy(transactions.categoryMajor, categoryMinor);

  const income = rows.reduce((total, row) => total + row.income, 0);
  const expense = rows.reduce((total, row) => total + row.expense, 0);
  return {
    ...cashflowOf(month, income, expense),
    byCategory: rows
      .map((row) => ({
        categoryMajor: row.categoryMajor,
        categoryMinor: row.categoryMinor,
        amount: v.parse(yenSchema, row.amount),
      }))
      .toSorted(
        (a, b) =>
          a.amount - b.amount ||
          compare(a.categoryMajor, b.categoryMajor) ||
          compare(a.categoryMinor ?? "", b.categoryMinor ?? ""),
      ),
  };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Every month from `from` through `to`, oldest first. A month without a
// transaction reads 0.
export async function getCashflow(
  db: Db,
  from: YearMonth,
  to: YearMonth,
): Promise<CashflowMonth[]> {
  const month = sql<string>`substr(${transactions.date}, 1, 7)`;
  const rows = await db
    .select({ month, income: incomeSum, expense: expenseSum })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        counted,
        gte(transactions.date, dayInMonth(from, 1)),
        lte(transactions.date, dayInMonth(to, 31)),
      ),
    )
    .groupBy(month);
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  return Array.from({ length: monthsBetween(from, to) + 1 }, (_, index) => {
    const at = addMonths(from, index);
    const row = byMonth.get(at);
    return cashflowOf(at, row?.income ?? 0, row?.expense ?? 0);
  });
}

function cashflowOf(month: YearMonth, income: number, expense: number): CashflowMonth {
  return {
    month,
    income: v.parse(yenSchema, income),
    expense: v.parse(yenSchema, expense),
    net: v.parse(yenSchema, income - expense),
  };
}
