import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as v from "valibot";
import { billingHistoryStart, billingSourceOf } from "../domain/billing-inference.ts";
import { settlementBanks } from "../domain/settlement-bank.ts";
import type { Db } from "../index.ts";
import {
  accounts,
  cardSettlementAccounts,
  cardWithdrawals,
  manualFlows,
  recurringFlows,
  transactions,
} from "../schema.ts";
import {
  yenSchema,
  type AccountSummary,
  type CardSettlementRow,
  type IsoDate,
  type ManualFlowRow,
  type RecurringFlowRow,
  type SettlementBank,
} from "../types.ts";
import { billedTransaction, countedTransaction } from "./counted.ts";

export async function listBanks(db: Db): Promise<AccountSummary[]> {
  return db
    .select({
      externalId: accounts.externalId,
      name: accounts.name,
      institution: accounts.institution,
    })
    .from(accounts)
    .where(eq(accounts.type, "bank"))
    .orderBy(accounts.id);
}

// Every card, set or not, in id order, with the billing the forecast uses
// as of `today`: the configured rule, else one inferred from the card's
// bills since billingHistoryStart.
export async function listCardSettlements(db: Db, today: IsoDate): Promise<CardSettlementRow[]> {
  const since = billingHistoryStart(today);
  const cardAccount = alias(accounts, "card");
  const bankAccount = alias(accounts, "bank");
  const [rows, banks, payments, statements, spending] = await Promise.all([
    db
      .select({
        card: {
          externalId: accounts.externalId,
          name: accounts.name,
          institution: accounts.institution,
        },
        closingDay: cardSettlementAccounts.closingDay,
        withdrawalDay: cardSettlementAccounts.withdrawalDay,
        withdrawalMonthOffset: cardSettlementAccounts.withdrawalMonthOffset,
      })
      .from(accounts)
      .leftJoin(cardSettlementAccounts, eq(cardSettlementAccounts.cardAccountId, accounts.id))
      .where(eq(accounts.type, "card"))
      .orderBy(accounts.id),
    getSettlementBanks(db),
    db
      .select({
        cardExternalId: cardAccount.externalId,
        date: transactions.date,
        amount: transactions.amount,
      })
      .from(transactions)
      .innerJoin(
        bankAccount,
        and(eq(bankAccount.id, transactions.accountId), eq(bankAccount.type, "bank")),
      )
      .innerJoin(
        cardAccount,
        and(eq(cardAccount.id, transactions.counterpartAccountId), eq(cardAccount.type, "card")),
      )
      .where(
        and(
          countedTransaction,
          lt(transactions.amount, v.parse(yenSchema, 0)),
          gte(transactions.date, since),
        ),
      ),
    db
      .select({
        cardExternalId: cardAccount.externalId,
        date: cardWithdrawals.date,
        amount: cardWithdrawals.amount,
      })
      .from(cardWithdrawals)
      .innerJoin(cardAccount, eq(cardAccount.id, cardWithdrawals.cardAccountId))
      .where(and(eq(cardWithdrawals.confirmed, true), gte(cardWithdrawals.date, since))),
    db
      .select({
        cardExternalId: accounts.externalId,
        date: transactions.date,
        amount: transactions.amount,
      })
      .from(transactions)
      .innerJoin(accounts, and(eq(accounts.id, transactions.accountId), eq(accounts.type, "card")))
      .where(and(billedTransaction, gte(transactions.date, since))),
  ]);
  const paymentsOf = Map.groupBy(payments, (row) => row.cardExternalId);
  const statementsOf = Map.groupBy(statements, (row) => row.cardExternalId);
  const spendingOf = Map.groupBy(spending, (row) => row.cardExternalId);
  return rows.map(({ card, closingDay, withdrawalDay, withdrawalMonthOffset }) => {
    const bank = banks.get(card.externalId) ?? null;
    return {
      card,
      bank,
      billing: billingSourceOf({
        configured:
          closingDay === null || withdrawalDay === null || withdrawalMonthOffset === null
            ? null
            : { closingDay, withdrawalDay, withdrawalMonthOffset },
        hasBank: bank !== null,
        payments: (paymentsOf.get(card.externalId) ?? []).map(({ date, amount }) => ({
          date,
          amount: v.parse(yenSchema, -amount),
        })),
        statements: statementsOf.get(card.externalId) ?? [],
        spending: spendingOf.get(card.externalId) ?? [],
        today,
      }),
    };
  });
}

// Each card's settlement bank by card external id: the configured one, else
// the bank whose latest outflow names the card as its transfer counterpart.
export async function getSettlementBanks(db: Db): Promise<Map<string, SettlementBank>> {
  const card = alias(accounts, "card");
  const bank = alias(accounts, "bank");
  const [configured, payments] = await Promise.all([
    db
      .select({ cardExternalId: card.externalId, bankExternalId: bank.externalId })
      .from(cardSettlementAccounts)
      .innerJoin(card, eq(card.id, cardSettlementAccounts.cardAccountId))
      .innerJoin(bank, eq(bank.id, cardSettlementAccounts.bankAccountId)),
    db
      .select({
        cardExternalId: card.externalId,
        bankExternalId: bank.externalId,
        date: transactions.date,
      })
      .from(transactions)
      .innerJoin(bank, and(eq(bank.id, transactions.accountId), eq(bank.type, "bank")))
      .innerJoin(card, and(eq(card.id, transactions.counterpartAccountId), eq(card.type, "card")))
      .where(and(countedTransaction, sql`${transactions.amount} < 0`))
      .orderBy(desc(transactions.date), desc(transactions.id)),
  ]);
  return settlementBanks(configured, payments);
}

export async function listRecurringFlows(db: Db): Promise<RecurringFlowRow[]> {
  return db
    .select({
      id: recurringFlows.id,
      accountExternalId: accounts.externalId,
      dayOfMonth: recurringFlows.dayOfMonth,
      amount: recurringFlows.amount,
      description: recurringFlows.description,
      active: recurringFlows.active,
    })
    .from(recurringFlows)
    .innerJoin(accounts, eq(accounts.id, recurringFlows.accountId))
    .orderBy(recurringFlows.dayOfMonth, recurringFlows.id);
}

export async function listManualFlows(db: Db): Promise<ManualFlowRow[]> {
  return db
    .select({
      id: manualFlows.id,
      accountExternalId: accounts.externalId,
      date: manualFlows.date,
      amount: manualFlows.amount,
      description: manualFlows.description,
    })
    .from(manualFlows)
    .innerJoin(accounts, eq(accounts.id, manualFlows.accountId))
    .orderBy(manualFlows.date, manualFlows.id);
}
