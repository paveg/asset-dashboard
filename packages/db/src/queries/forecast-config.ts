import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../index.ts";
import { accounts, cardSettlementAccounts, manualFlows, recurringFlows } from "../schema.ts";
import type {
  AccountSummary,
  CardSettlementRow,
  ManualFlowRow,
  RecurringFlowRow,
} from "../types.ts";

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
  const bank = alias(accounts, "bank");
  const rows = await db
    .select({
      card: {
        externalId: accounts.externalId,
        name: accounts.name,
        institution: accounts.institution,
      },
      bankExternalId: bank.externalId,
      closingDay: cardSettlementAccounts.closingDay,
      withdrawalDay: cardSettlementAccounts.withdrawalDay,
      withdrawalMonthOffset: cardSettlementAccounts.withdrawalMonthOffset,
    })
    .from(accounts)
    .leftJoin(cardSettlementAccounts, eq(cardSettlementAccounts.cardAccountId, accounts.id))
    .leftJoin(bank, eq(bank.id, cardSettlementAccounts.bankAccountId))
    .where(eq(accounts.type, "card"))
    .orderBy(accounts.id);
  return rows.map(({ card, bankExternalId, closingDay, withdrawalDay, withdrawalMonthOffset }) => ({
    card,
    bankExternalId,
    billing:
      closingDay === null || withdrawalDay === null || withdrawalMonthOffset === null
        ? null
        : { closingDay, withdrawalDay, withdrawalMonthOffset },
  }));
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
