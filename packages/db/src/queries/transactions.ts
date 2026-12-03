import { and, between, count, desc, eq, min, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../index.ts";
import { daysBetween, monthOf } from "../domain/calendar.ts";
import { moneyforwardMonthUrl } from "../domain/moneyforward.ts";
import { accounts, cashFlowReads, transactions } from "../schema.ts";
import type { IsoDate, TransactionFilter, TransactionKind, TransactionList } from "../types.ts";
import { countedTransaction, listedTransaction } from "./counted.ts";

const KIND: Record<TransactionKind, SQL | undefined> = {
  income: and(eq(transactions.isTransfer, false), sql`${transactions.amount} > 0`),
  expense: and(eq(transactions.isTransfer, false), sql`${transactions.amount} < 0`),
  transfer: eq(transactions.isTransfer, true),
};

// The 明細 of every account from through to, whatever its type, newest first.
export async function listTransactions(
  db: Db,
  filter: TransactionFilter,
  today: IsoDate,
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
        between(transactions.date, filter.from, filter.to),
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
    from: filter.from,
    to: filter.to,
    moneyforwardUrl: moneyforwardMonthUrl(monthOf(filter.from)),
    readAt: await readAt(db, filter.from, filter.to < today ? filter.to : today),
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

// The oldest last read of the days from through to, or null when one of them
// was never read or there are none.
async function readAt(db: Db, from: IsoDate, to: IsoDate): Promise<string | null> {
  if (to < from) return null;
  const [reads] = await db
    .select({ days: count(), oldest: min(cashFlowReads.fetchedAt) })
    .from(cashFlowReads)
    .where(between(cashFlowReads.date, from, to));
  return reads?.days === daysBetween(from, to) + 1 ? reads.oldest : null;
}
