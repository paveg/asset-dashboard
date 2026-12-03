import { and, eq } from "drizzle-orm";
import type { Db } from "../index.ts";
import {
  accounts,
  balanceFloors,
  cardSettlementAccounts,
  floorScopeKey,
  manualFlows,
  recurringFlows,
} from "../schema.ts";
import type {
  BalanceFloorInput,
  CardSettlementInput,
  ManualFlowInput,
  ManualFlowRow,
  RecurringFlowInput,
  RecurringFlowRow,
} from "../types.ts";

// The config routes are the only writers of these tables. Each write names
// accounts by external id, and fails when the id is not an account of the
// type the table needs.

export type ConfigError = "unknown_card" | "unknown_bank" | "unknown_flow";
export type ConfigResult<T> = { ok: true; value: T } | { ok: false; error: ConfigError };

export async function setCardSettlement(
  db: Db,
  cardExternalId: string,
  input: CardSettlementInput,
): Promise<ConfigResult<CardSettlementInput & { cardExternalId: string }>> {
  const cardAccountId = await accountIdOf(db, cardExternalId, "card");
  if (cardAccountId === null) return { ok: false, error: "unknown_card" };
  const bankAccountId = await accountIdOf(db, input.bankExternalId, "bank");
  if (bankAccountId === null) return { ok: false, error: "unknown_bank" };
  const settlement = {
    bankAccountId,
    closingDay: input.billing?.closingDay ?? null,
    withdrawalDay: input.billing?.withdrawalDay ?? null,
    withdrawalMonthOffset: input.billing?.withdrawalMonthOffset ?? null,
  };
  await db
    .insert(cardSettlementAccounts)
    .values({ cardAccountId, ...settlement })
    .onConflictDoUpdate({ target: cardSettlementAccounts.cardAccountId, set: settlement });
  return { ok: true, value: { cardExternalId, ...input } };
}

export async function createRecurringFlow(
  db: Db,
  input: RecurringFlowInput,
): Promise<ConfigResult<RecurringFlowRow>> {
  const { accountExternalId, ...flow } = input;
  const accountId = await accountIdOf(db, accountExternalId, "bank");
  if (accountId === null) return { ok: false, error: "unknown_bank" };
  const { id } = await db
    .insert(recurringFlows)
    .values({ ...flow, accountId })
    .returning({ id: recurringFlows.id })
    .get();
  return { ok: true, value: { ...input, id } };
}

export async function updateRecurringFlow(
  db: Db,
  id: number,
  input: RecurringFlowInput,
): Promise<ConfigResult<RecurringFlowRow>> {
  const { accountExternalId, ...flow } = input;
  const accountId = await accountIdOf(db, accountExternalId, "bank");
  if (accountId === null) return { ok: false, error: "unknown_bank" };
  const [updated] = await db
    .update(recurringFlows)
    .set({ ...flow, accountId })
    .where(eq(recurringFlows.id, id))
    .returning({ id: recurringFlows.id });
  return updated ? { ok: true, value: { ...input, id } } : unknownFlow;
}

export async function deleteRecurringFlow(db: Db, id: number): Promise<ConfigResult<null>> {
  const [deleted] = await db
    .delete(recurringFlows)
    .where(eq(recurringFlows.id, id))
    .returning({ id: recurringFlows.id });
  return deleted ? { ok: true, value: null } : unknownFlow;
}

export async function createManualFlow(
  db: Db,
  input: ManualFlowInput,
): Promise<ConfigResult<ManualFlowRow>> {
  const { accountExternalId, ...flow } = input;
  const accountId = await accountIdOf(db, accountExternalId, "bank");
  if (accountId === null) return { ok: false, error: "unknown_bank" };
  const { id } = await db
    .insert(manualFlows)
    .values({ ...flow, accountId })
    .returning({ id: manualFlows.id })
    .get();
  return { ok: true, value: { ...input, id } };
}

export async function deleteManualFlow(db: Db, id: number): Promise<ConfigResult<null>> {
  const [deleted] = await db
    .delete(manualFlows)
    .where(eq(manualFlows.id, id))
    .returning({ id: manualFlows.id });
  return deleted ? { ok: true, value: null } : unknownFlow;
}

export async function setBalanceFloor(
  db: Db,
  input: BalanceFloorInput,
): Promise<ConfigResult<BalanceFloorInput>> {
  const accountId =
    input.scope === "total" ? null : await accountIdOf(db, input.accountExternalId, "bank");
  if (input.scope === "account" && accountId === null) return { ok: false, error: "unknown_bank" };
  await db
    .insert(balanceFloors)
    .values({ accountId, floor: input.floor })
    .onConflictDoUpdate({
      target: floorScopeKey(balanceFloors.accountId),
      set: { floor: input.floor },
    });
  return { ok: true, value: input };
}

const unknownFlow = { ok: false, error: "unknown_flow" } as const;

async function accountIdOf(
  db: Db,
  externalId: string,
  type: "bank" | "card",
): Promise<number | null> {
  const [account] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.externalId, externalId), eq(accounts.type, type)));
  return account?.id ?? null;
}
