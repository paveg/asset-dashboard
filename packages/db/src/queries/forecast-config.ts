import { eq } from "drizzle-orm";
import type { Db } from "../index.ts";
import { accounts, manualFlows, recurringFlows } from "../schema.ts";
import type { ManualFlowRow, RecurringFlowRow } from "../types.ts";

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
