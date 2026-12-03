import { and, desc, eq, like, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../index.ts";
import { accounts, transactions } from "../schema.ts";
import type { TransactionFilter, TransactionKind, TransactionList, YearMonth } from "../types.ts";
import { countedTransaction, listedTransaction } from "./counted.ts";

const KIND: Record<TransactionKind, SQL | undefined> = {
  income: and(eq(transactions.isTransfer, false), sql`${transactions.amount} > 0`),
  expense: and(eq(transactions.isTransfer, false), sql`${transactions.amount} < 0`),
  transfer: eq(transactions.isTransfer, true),
};

// The month's 明細 of every account, whatever its type, newest first.
export async function listTransactions(
  db: Db,
  filter: TransactionFilter,
): Promise<TransactionList> {
  const counterpart = alias(accounts, "counterpart");
  const rows = await db
    .select({
      externalId: transactions.externalId,
      date: transactions.date,
      amount: transactions.amount,
      description: transactions.description,
      categoryMajor: transactions.categoryMajor,
      categoryMinor: transactions.categoryMinor,
      isTransfer: transactions.isTransfer,
      excluded: transactions.excluded,
      account: { externalId: accounts.externalId, name: accounts.name, type: accounts.type },
      counterpartExternalId: counterpart.externalId,
      counterpartName: counterpart.name,
      counterpartType: counterpart.type,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(counterpart, eq(counterpart.id, transactions.counterpartAccountId))
    .where(
      and(
        like(transactions.date, `${filter.month}-%`),
        filter.account === undefined ? undefined : eq(accounts.externalId, filter.account),
        filter.category === undefined ? undefined : eq(transactions.categoryMajor, filter.category),
        filter.kind === undefined ? undefined : KIND[filter.kind],
        filter.q === undefined
          ? undefined
          : sql`instr(lower(${transactions.description}), lower(${filter.q})) > 0`,
        filter.includeExcluded ? listedTransaction : countedTransaction,
      ),
    )
    .orderBy(desc(transactions.date), desc(transactions.id));

  return {
    month: filter.month,
    moneyforwardUrl: moneyforwardMonthUrl(filter.month),
    transactions: rows.map(
      ({ counterpartExternalId, counterpartName, counterpartType, ...row }) => ({
        ...row,
        counterpart:
          counterpartExternalId === null || counterpartName === null || counterpartType === null
            ? null
            : { externalId: counterpartExternalId, name: counterpartName, type: counterpartType },
      }),
    ),
  };
}

// /cf from the 1st of the month, in the query shape of /cf's own CSV link.
// Not yet opened on the live site.
function moneyforwardMonthUrl(month: YearMonth): string {
  const [year = "", monthNumber = ""] = month.split("-");
  return `https://moneyforward.com/cf?from=${year}/${monthNumber}/01&month=${Number(monthNumber)}&year=${year}`;
}
