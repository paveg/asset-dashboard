import { and, eq, lte, max, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as v from "valibot";
import {
  projectCashFlow,
  suggestTransfers,
  type CashFlowProjection,
  type TransferSuggestion,
} from "../domain/cash-flow.ts";
import type { Db } from "../index.ts";
import {
  accounts,
  assetSnapshots,
  balanceFloors,
  cardSettlementAccounts,
  cardWithdrawals,
  manualFlows,
  recurringFlows,
} from "../schema.ts";
import { yenSchema, type IsoDate } from "../types.ts";

export type CashForecast = CashFlowProjection & { suggestions: TransferSuggestion[] };

// A bank's balance is the sum of its latest asset snapshot. The flows read
// reach back past `from`, because projectCashFlow applies every flow after
// each bank's snapshot date. A scope without a configured floor has a floor
// of 0.
export async function getCashForecast(
  db: Db,
  { from, to }: { from: IsoDate; to: IsoDate },
): Promise<CashForecast> {
  const latest = db
    .select({
      accountId: assetSnapshots.accountId,
      date: max(assetSnapshots.date).as("latest_date"),
    })
    .from(assetSnapshots)
    .groupBy(assetSnapshots.accountId)
    .as("latest");
  const card = alias(accounts, "card");
  const settlementBank = alias(accounts, "settlement_bank");

  // Not db.batch: D1 batch results map columns by name, so the two
  // external_id columns of the withdrawal join would collide.
  const [banks, floors, recurring, manual, withdrawals] = await Promise.all([
    db
      .select({
        id: accounts.id,
        externalId: accounts.externalId,
        name: accounts.name,
        institution: accounts.institution,
        balanceDate: latest.date,
        balance: sql<number | null>`sum(${assetSnapshots.amount})`,
      })
      .from(accounts)
      .leftJoin(latest, eq(latest.accountId, accounts.id))
      .leftJoin(
        assetSnapshots,
        and(eq(assetSnapshots.accountId, accounts.id), eq(assetSnapshots.date, latest.date)),
      )
      .where(eq(accounts.type, "bank"))
      .groupBy(accounts.id)
      .orderBy(accounts.id),
    db.select().from(balanceFloors),
    db.select().from(recurringFlows).orderBy(recurringFlows.id),
    db.select().from(manualFlows).where(lte(manualFlows.date, to)),
    db
      .select({
        card: { externalId: card.externalId, name: card.name, institution: card.institution },
        settlementBankExternalId: settlementBank.externalId,
        statementMonth: cardWithdrawals.statementMonth,
        date: cardWithdrawals.date,
        amount: cardWithdrawals.amount,
        confirmed: cardWithdrawals.confirmed,
      })
      .from(cardWithdrawals)
      .innerJoin(card, eq(card.id, cardWithdrawals.cardAccountId))
      .leftJoin(
        cardSettlementAccounts,
        eq(cardSettlementAccounts.cardAccountId, cardWithdrawals.cardAccountId),
      )
      .leftJoin(settlementBank, eq(settlementBank.id, cardSettlementAccounts.bankAccountId))
      .where(lte(cardWithdrawals.date, to)),
  ]);

  const floorOf = (accountId: number | null) =>
    floors.find((floor) => floor.accountId === accountId)?.floor ?? v.parse(yenSchema, 0);
  const projection = projectCashFlow({
    from,
    to,
    totalFloor: floorOf(null),
    banks: banks.map((bank) => ({
      account: { externalId: bank.externalId, name: bank.name, institution: bank.institution },
      balance: v.parse(yenSchema, bank.balance ?? 0),
      balanceDate: bank.balanceDate,
      floor: floorOf(bank.id),
      recurringFlows: recurring.filter((flow) => flow.accountId === bank.id),
      manualFlows: manual.filter((flow) => flow.accountId === bank.id),
    })),
    cardWithdrawals: withdrawals,
  });
  return { ...projection, suggestions: suggestTransfers(projection) };
}
