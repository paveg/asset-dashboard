import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { settlementBanks } from "../domain/settlement-bank.ts";
import type { Db } from "../index.ts";
import {
  accounts,
  cardSettlementAccounts,
  manualFlows,
  recurringFlows,
  transactions,
} from "../schema.ts";
import type {
  AccountSummary,
  CardSettlementRow,
  ManualFlowRow,
  RecurringFlowRow,
  SettlementBank,
} from "../types.ts";
import { countedTransaction } from "./counted.ts";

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

// Every card, set or not, in id order.
export async function listCardSettlements(db: Db): Promise<CardSettlementRow[]> {
  const [rows, banks] = await Promise.all([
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
  ]);
  return rows.map(({ card, closingDay, withdrawalDay, withdrawalMonthOffset }) => ({
    card,
    bank: banks.get(card.externalId) ?? null,
    billing:
      closingDay === null || withdrawalDay === null || withdrawalMonthOffset === null
        ? null
        : { closingDay, withdrawalDay, withdrawalMonthOffset },
  }));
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
