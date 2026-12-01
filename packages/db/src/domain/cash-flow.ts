import * as v from "valibot";
import { yenSchema, type AccountSummary, type IsoDate, type YearMonth, type Yen } from "../types.ts";
import { addDays, monthlyOccurrences } from "./calendar.ts";

export type RecurringFlow = {
  id: number;
  dayOfMonth: number;
  amount: Yen;
  description: string;
  active: boolean;
};

export type ManualFlow = { id: number; date: IsoDate; amount: Yen; description: string };

export type BankInput = {
  account: AccountSummary;
  balance: Yen;
  balanceDate: IsoDate | null;
  floor: Yen;
  recurringFlows: RecurringFlow[];
  manualFlows: ManualFlow[];
};

export type CardWithdrawal = {
  card: AccountSummary;
  settlementBankExternalId: string | null;
  statementMonth: YearMonth;
  date: IsoDate;
  amount: Yen;
  confirmed: boolean;
};

export type CashFlowInput = {
  from: IsoDate;
  to: IsoDate;
  totalFloor: Yen;
  banks: BankInput[];
  cardWithdrawals: CardWithdrawal[];
};

type ScheduledFlow = {
  date: IsoDate;
  accountExternalId: string;
  amount: Yen;
  description: string;
} & (
  | { kind: "card_withdrawal"; card: AccountSummary; statementMonth: YearMonth; confirmed: boolean }
  | { kind: "recurring"; recurringFlowId: number }
  | { kind: "manual"; manualFlowId: number }
);

export type CashEvent = ScheduledFlow & { balanceAfter: Yen };

export type ScopeProjection = {
  startBalance: Yen;
  endBalance: Yen;
  minBalance: Yen;
  minDate: IsoDate;
  floor: Yen;
  floorBreachDate: IsoDate | null;
  events: CashEvent[];
};

export type BankProjection = ScopeProjection & {
  account: AccountSummary;
  balanceDate: IsoDate | null;
};

export type UnmappedCard = {
  card: AccountSummary;
  withdrawals: { statementMonth: YearMonth; date: IsoDate; amount: Yen; confirmed: boolean }[];
};

export type CashFlowProjection = {
  from: IsoDate;
  to: IsoDate;
  total: ScopeProjection;
  banks: BankProjection[];
  unmappedCards: UnmappedCard[];
};

export type TransferSuggestion = {
  source: AccountSummary;
  destination: AccountSummary;
  amount: Yen;
  deadline: IsoDate;
};

// Projects each bank and the total of all banks over [from, to]. Each balance
// starts at the bank's current balance on `from`. Flows dated before `from` or
// after `to` are ignored. A card withdrawal lands on the card's settlement
// bank, and a card without one lands in unmappedCards instead.
export function projectCashFlow(input: CashFlowInput): CashFlowProjection {
  const { from, to } = input;
  const banks = new Map(
    input.banks.map((bank) => [
      bank.account.externalId,
      { bank, flows: scheduledFlowsOf(bank, from, to) },
    ]),
  );
  const unmappedCards = new Map<string, UnmappedCard>();

  const withdrawals = input.cardWithdrawals
    .filter(({ date }) => from <= date && date <= to)
    .toSorted((a, b) => compare(a.date, b.date) || compare(a.card.externalId, b.card.externalId));
  for (const { card, settlementBankExternalId, statementMonth, date, amount, confirmed } of withdrawals) {
    const settlement =
      settlementBankExternalId === null ? undefined : banks.get(settlementBankExternalId);
    if (settlement) {
      settlement.flows.push({
        kind: "card_withdrawal",
        card,
        statementMonth,
        confirmed,
        date,
        accountExternalId: settlement.bank.account.externalId,
        amount: v.parse(yenSchema, -amount),
        description: card.name,
      });
    } else {
      const unmapped = unmappedCards.get(card.externalId) ?? { card, withdrawals: [] };
      unmapped.withdrawals.push({ statementMonth, date, amount, confirmed });
      unmappedCards.set(card.externalId, unmapped);
    }
  }

  const projected = [...banks.values()];
  const totalBalance = input.banks.reduce((sum, bank) => sum + bank.balance, 0);
  return {
    from,
    to,
    total: project(
      v.parse(yenSchema, totalBalance),
      input.totalFloor,
      from,
      projected.flatMap(({ flows }) => flows),
    ),
    banks: projected.map(({ bank, flows }) => ({
      account: bank.account,
      balanceDate: bank.balanceDate,
      ...project(bank.balance, bank.floor, from, flows),
    })),
    unmappedCards: [...unmappedCards.values()],
  };
}

// For each bank whose balance falls below its floor, finds one other bank
// whose lowest balance stays above its own floor by at least the shortfall,
// preferring the largest surplus. The deadline is the day before the balance
// first falls below the floor, or `from` if that day has passed. A donor's
// surplus shrinks by each transfer it is asked for. A bank that no single
// donor can cover gets no suggestion.
export function suggestTransfers(projection: CashFlowProjection): TransferSuggestion[] {
  const donors = projection.banks.map((bank) => ({
    account: bank.account,
    surplus: bank.minBalance - bank.floor,
  }));
  const shortBanks = projection.banks
    .flatMap((bank) =>
      bank.floorBreachDate === null
        ? []
        : [
            {
              account: bank.account,
              shortfall: bank.floor - bank.minBalance,
              deadline: latest(projection.from, addDays(bank.floorBreachDate, -1)),
            },
          ],
    )
    .toSorted(
      (a, b) =>
        compare(a.deadline, b.deadline) || compare(a.account.externalId, b.account.externalId),
    );

  const suggestions: TransferSuggestion[] = [];
  for (const { account, shortfall, deadline } of shortBanks) {
    const [donor] = donors
      .filter(
        (candidate) =>
          candidate.account.externalId !== account.externalId && candidate.surplus >= shortfall,
      )
      .toSorted(
        (a, b) => b.surplus - a.surplus || compare(a.account.externalId, b.account.externalId),
      );
    if (!donor) continue;
    donor.surplus -= shortfall;
    suggestions.push({
      source: donor.account,
      destination: account,
      amount: v.parse(yenSchema, shortfall),
      deadline,
    });
  }
  return suggestions;
}

function scheduledFlowsOf(bank: BankInput, from: IsoDate, to: IsoDate): ScheduledFlow[] {
  const accountExternalId = bank.account.externalId;
  return [
    ...bank.recurringFlows
      .filter((flow) => flow.active)
      .flatMap((flow) =>
        monthlyOccurrences(flow.dayOfMonth, from, to).map(
          (date): ScheduledFlow => ({
            kind: "recurring",
            recurringFlowId: flow.id,
            date,
            accountExternalId,
            amount: flow.amount,
            description: flow.description,
          }),
        ),
      ),
    ...bank.manualFlows
      .filter((flow) => from <= flow.date && flow.date <= to)
      .map(
        (flow): ScheduledFlow => ({
          kind: "manual",
          manualFlowId: flow.id,
          date: flow.date,
          accountExternalId,
          amount: flow.amount,
          description: flow.description,
        }),
      ),
  ];
}

// Flows on the same date apply in ascending amount, so every outflow lands
// before any inflow and the day's lowest balance shows up as an event. The
// source key breaks the remaining ties so the order never depends on input.
function project(
  startBalance: Yen,
  floor: Yen,
  from: IsoDate,
  flows: ScheduledFlow[],
): ScopeProjection {
  let balance = startBalance;
  let minBalance = startBalance;
  let minDate = from;
  let floorBreachDate = startBalance < floor ? from : null;
  const events: CashEvent[] = [];
  for (const flow of flows.toSorted(
    (a, b) =>
      compare(a.date, b.date) || a.amount - b.amount || compare(sourceKey(a), sourceKey(b)),
  )) {
    balance = v.parse(yenSchema, balance + flow.amount);
    if (balance < minBalance) {
      minBalance = balance;
      minDate = flow.date;
    }
    if (floorBreachDate === null && balance < floor) floorBreachDate = flow.date;
    events.push({ ...flow, balanceAfter: balance });
  }
  return { startBalance, endBalance: balance, minBalance, minDate, floor, floorBreachDate, events };
}

function sourceKey(flow: ScheduledFlow): string {
  switch (flow.kind) {
    case "card_withdrawal":
      return `card:${flow.card.externalId}:${flow.statementMonth}`;
    case "recurring":
      return `recurring:${flow.recurringFlowId}`;
    case "manual":
      return `manual:${flow.manualFlowId}`;
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function latest(a: IsoDate, b: IsoDate): IsoDate {
  return a < b ? b : a;
}
