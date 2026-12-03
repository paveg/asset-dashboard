import { and, eq, gte, like, lt, sql } from "drizzle-orm";
import * as v from "valibot";
import type { Db } from "../index.ts";
import { addMonths, dayInMonth } from "../domain/calendar.ts";
import { INCOME_MAJOR } from "../domain/income.ts";
import { transactions } from "../schema.ts";
import { yenSchema, type CashflowMonth, type MonthlySummary, type YearMonth } from "../types.ts";

// The rules every income and expense figure shares. Transfers between
// accounts are neither, and each transaction counts as income when it brings
// money in and as expense when it takes money out.
const counted = eq(transactions.isTransfer, false);
const incomeSum = sql<number>`sum(max(${transactions.amount}, 0))`;
const expenseSum = sql<number>`sum(max(-${transactions.amount}, 0))`;
const amountSum = sql<number>`sum(${transactions.amount})`;

export async function getMonthlySummary(db: Db, month: YearMonth): Promise<MonthlySummary> {
  const inMonth = like(transactions.date, `${month}-%`);
  const [rows, incomeRows] = await Promise.all([
    db
      .select({
        categoryMajor: transactions.categoryMajor,
        income: incomeSum,
        expense: expenseSum,
        amount: amountSum,
      })
      .from(transactions)
      .where(and(counted, inMonth))
      .groupBy(transactions.categoryMajor)
      .orderBy(amountSum),
    db
      .select({ categoryMinor: transactions.categoryMinor, amount: amountSum })
      .from(transactions)
      .where(and(counted, inMonth, eq(transactions.categoryMajor, INCOME_MAJOR)))
      .groupBy(transactions.categoryMinor),
  ]);

  const income = rows.reduce((total, row) => total + row.income, 0);
  const expense = rows.reduce((total, row) => total + row.expense, 0);
  return {
    ...cashflowOf(month, income, expense),
    byCategory: rows.map((row) => ({
      categoryMajor: row.categoryMajor,
      amount: v.parse(yenSchema, row.amount),
    })),
    incomeByCategory: [
      ...incomeRows.map((row) => ({
        category: row.categoryMinor ?? INCOME_MAJOR,
        amount: row.amount,
      })),
      ...rows
        .filter((row) => row.categoryMajor !== INCOME_MAJOR)
        .map((row) => ({ category: row.categoryMajor, amount: row.amount })),
    ]
      .filter((row) => row.amount > 0)
      .toSorted((a, b) => b.amount - a.amount || (a.category < b.category ? -1 : 1))
      .map((row) => ({ category: row.category, amount: v.parse(yenSchema, row.amount) })),
  };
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
    .where(
      and(
        counted,
        gte(transactions.date, dayInMonth(from, 1)),
        lt(transactions.date, dayInMonth(addMonths(to, 1), 1)),
      ),
    )
    .groupBy(month);
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  const months: CashflowMonth[] = [];
  for (let at = from; at <= to; at = addMonths(at, 1)) {
    const row = byMonth.get(at);
    months.push(cashflowOf(at, row?.income ?? 0, row?.expense ?? 0));
  }
  return months;
}

function cashflowOf(month: YearMonth, income: number, expense: number): CashflowMonth {
  return {
    month,
    income: v.parse(yenSchema, income),
    expense: v.parse(yenSchema, expense),
    net: v.parse(yenSchema, income - expense),
  };
}
