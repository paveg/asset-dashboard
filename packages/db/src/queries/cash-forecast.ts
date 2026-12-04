import { and, eq, gte, inArray, isNotNull, lt, lte, max, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as v from "valibot";
import { addDays } from "../domain/calendar.ts";
import { billingPeriods, withCardEstimates, type CardBilling } from "../domain/card-billing.ts";
import {
  projectCashFlow,
  suggestTransfers,
  type CardWithdrawal,
  type CashFlowProjection,
  type TransferSuggestion,
} from "../domain/cash-flow.ts";
import {
  expectedIncomes,
  INCOME_MAJOR,
  INCOME_SERIES,
  SALARY_MINOR,
  salaryHistoryStart,
} from "../domain/income.ts";
import { expectedLoanRepayments, LOAN_SERIES } from "../domain/loan-repayment.ts";
import { seriesHistoryStart, type BankTransaction } from "../domain/monthly-series.ts";
import {
  expectedPeriodicFlows,
  expectedStandingTransfers,
  periodicHistoryStart,
} from "../domain/periodic-flow.ts";
import type { Db } from "../index.ts";
import { getSettlementBanks } from "./forecast-config.ts";
import {
  accounts,
  assetSnapshots,
  balanceFloors,
  cardSettlementAccounts,
  cardWithdrawals,
  manualFlows,
  recurringFlows,
  transactions,
} from "../schema.ts";
import { yenSchema, type IsoDate } from "../types.ts";
import { countedTransaction, isCountedAccountType } from "./counted.ts";

export type CashForecast = CashFlowProjection & { suggestions: TransferSuggestion[] };

// A bank's balance is the sum of its latest asset snapshot. The flows read
// reach back past `from`, because projectCashFlow applies every flow after
// each bank's snapshot date, so the card estimates start at the earliest of
// `from` and the day after each snapshot. `today` decides which billing
// periods are still open. A scraped withdrawal lands on the card's configured
// bank, else its derived one. Only a configured card has a billing rule, so
// only it gets estimates. Loan repayments, incomes, periodic flows and
// standing transfers are expected from the banks' recent transactions, and a
// salary from its payments of the last two years too (see
// salaryHistoryStart). A scope without a configured floor has a floor of 0.
export async function getCashForecast(
  db: Db,
  { from, to, today }: { from: IsoDate; to: IsoDate; today: IsoDate },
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
  const counterpart = alias(accounts, "counterpart");
  const historyStart = [
    seriesHistoryStart(today, LOAN_SERIES),
    seriesHistoryStart(today, INCOME_SERIES),
    periodicHistoryStart(today),
  ].reduce((a, b) => (a < b ? a : b));

  // Not db.batch: D1 batch results map columns by name, so the two
  // external_id columns of the card joins would collide.
  const [
    banks,
    floors,
    recurring,
    manual,
    scrapedRows,
    settlementBanks,
    billingRows,
    bankTransactions,
  ] = await Promise.all([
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
        statementMonth: cardWithdrawals.statementMonth,
        date: cardWithdrawals.date,
        amount: cardWithdrawals.amount,
        confirmed: cardWithdrawals.confirmed,
      })
      .from(cardWithdrawals)
      .innerJoin(card, eq(card.id, cardWithdrawals.cardAccountId))
      .where(lte(cardWithdrawals.date, to)),
    getSettlementBanks(db),
    db
      .select({
        cardAccountId: card.id,
        card: { externalId: card.externalId, name: card.name, institution: card.institution },
        settlementBankExternalId: settlementBank.externalId,
        closingDay: cardSettlementAccounts.closingDay,
        withdrawalDay: cardSettlementAccounts.withdrawalDay,
        withdrawalMonthOffset: cardSettlementAccounts.withdrawalMonthOffset,
      })
      .from(cardSettlementAccounts)
      .innerJoin(card, eq(card.id, cardSettlementAccounts.cardAccountId))
      .innerJoin(settlementBank, eq(settlementBank.id, cardSettlementAccounts.bankAccountId))
      .where(isNotNull(cardSettlementAccounts.closingDay)),
    db
      .select({
        externalId: transactions.externalId,
        accountExternalId: accounts.externalId,
        date: transactions.date,
        amount: transactions.amount,
        categoryMajor: transactions.categoryMajor,
        categoryMinor: transactions.categoryMinor,
        description: transactions.description,
        isTransfer: transactions.isTransfer,
        counterpartExternalId: counterpart.externalId,
        counterpartType: counterpart.type,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      // The forecast knows no counterpart outside the counted accounts.
      .leftJoin(
        counterpart,
        and(
          eq(counterpart.id, transactions.counterpartAccountId),
          isCountedAccountType(counterpart.type),
        ),
      )
      .where(
        and(
          eq(accounts.type, "bank"),
          countedTransaction,
          or(
            gte(transactions.date, historyStart),
            and(
              gte(transactions.date, salaryHistoryStart(today)),
              eq(transactions.categoryMajor, INCOME_MAJOR),
              eq(transactions.categoryMinor, SALARY_MINOR),
            ),
          ),
        ),
      ),
  ]);

  const scraped = scrapedRows.map(({ confirmed, ...row }): CardWithdrawal => ({
    ...row,
    settlementBankExternalId: settlementBanks.get(row.card.externalId)?.externalId ?? null,
    basis: { kind: confirmed ? "confirmed" : "unconfirmed" },
  }));
  // The table's check keeps the three rule columns all set or all null.
  const billings = billingRows.flatMap(
    ({ closingDay, withdrawalDay, withdrawalMonthOffset, ...row }) =>
      closingDay === null || withdrawalDay === null || withdrawalMonthOffset === null
        ? []
        : [{ ...row, rule: { closingDay, withdrawalDay, withdrawalMonthOffset } }],
  );
  const estimatesFrom = banks.reduce(
    (start, bank) =>
      bank.balanceDate === null || start <= bank.balanceDate ? start : addDays(bank.balanceDate, 1),
    from,
  );
  const spending = await cardSpending(db, billings, estimatesFrom, to);
  const bankRows = bankTransactions.map(
    ({ counterpartExternalId, counterpartType, ...row }): BankTransaction => ({
      ...row,
      counterpart:
        counterpartExternalId === null || counterpartType === null
          ? null
          : { externalId: counterpartExternalId, type: counterpartType },
    }),
  );
  // Only a salary reads the transactions before historyStart.
  const recentRows = bankRows.filter((row) => historyStart <= row.date);
  const loanRepayments = expectedLoanRepayments({ today, to, transactions: recentRows });
  const incomes = expectedIncomes({ today, to, transactions: bankRows });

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
      loanRepayments: loanRepayments.filter(
        (repayment) => repayment.accountExternalId === bank.externalId,
      ),
      incomes: incomes.filter((income) => income.accountExternalId === bank.externalId),
    })),
    cardWithdrawals: withCardEstimates({
      from: estimatesFrom,
      to,
      today,
      scraped,
      billings,
      spending,
    }),
    periodicFlows: expectedPeriodicFlows({ today, to, transactions: recentRows }),
    standingTransfers: expectedStandingTransfers({ today, to, transactions: recentRows }),
  });
  return { ...projection, suggestions: suggestTransfers(projection) };
}

// The transactions of the billed cards that fall in a billing period
// withdrawn in [from, to], but an inbound transfer, which is a bank paying
// the card. An outbound one, such as a fund 積立 charged to the card, is
// spending the card bills.
async function cardSpending(
  db: Db,
  billings: (CardBilling & { cardAccountId: number })[],
  from: IsoDate,
  to: IsoDate,
) {
  const periods = billings.flatMap(({ rule }) => billingPeriods(rule, from, to));
  const [first, ...rest] = periods;
  if (!first) return [];
  const start = rest.reduce(
    (date, period) => (period.start < date ? period.start : date),
    first.start,
  );
  const end = rest.reduce((date, period) => (period.end > date ? period.end : date), first.end);
  return db
    .select({
      cardExternalId: accounts.externalId,
      date: transactions.date,
      amount: transactions.amount,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        inArray(
          transactions.accountId,
          billings.map((billing) => billing.cardAccountId),
        ),
        or(eq(transactions.isTransfer, false), lt(transactions.amount, v.parse(yenSchema, 0))),
        countedTransaction,
        gte(transactions.date, start),
        lte(transactions.date, end),
      ),
    );
}
