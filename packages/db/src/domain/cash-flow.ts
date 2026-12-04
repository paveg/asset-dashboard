import * as v from "valibot";
import {
  yenSchema,
  type AccountSummary,
  type IsoDate,
  type YearMonth,
  type Yen,
} from "../types.ts";
import { addDays, monthlyOccurrences } from "./calendar.ts";
import type { ExpectedIncome, PaidMonth } from "./income.ts";
import type { LoanRepayment } from "./loan-repayment.ts";
import type { SeriesHistory } from "./monthly-series.ts";
import type { ExpectedPeriodicFlow, ExpectedStandingTransfer } from "./periodic-flow.ts";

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
  loanRepayments: LoanRepayment[];
  incomes: ExpectedIncome[];
};

// Where a withdrawal amount comes from. A scraped statement is confirmed
// once the card issuer fixes the amount. An estimate sums the card's
// spending over its billing period [periodStart, periodEnd], which is still
// open, and so still growing, until periodEnd has passed. A card with no
// billing rule is expected at the largest of its latest `months` bills.
export type WithdrawalBasis =
  | { kind: "confirmed" }
  | { kind: "unconfirmed" }
  | { kind: "estimated"; periodStart: IsoDate; periodEnd: IsoDate; open: boolean }
  | { kind: "recent"; months: number };

// statementMonth is the scraped statement's month, or an estimate's closing
// month.
export type CardWithdrawal = {
  card: AccountSummary;
  settlementBankExternalId: string | null;
  statementMonth: YearMonth;
  date: IsoDate;
  amount: Yen;
  basis: WithdrawalBasis;
};

export type CashFlowInput = {
  from: IsoDate;
  to: IsoDate;
  totalFloor: Yen;
  banks: BankInput[];
  cardWithdrawals: CardWithdrawal[];
  periodicFlows: ExpectedPeriodicFlow[];
  standingTransfers: ExpectedStandingTransfer[];
};

// accountExternalId is null only for the withdrawal of a card without a
// settlement bank, which moves the total and no bank.
type ScheduledFlow = {
  date: IsoDate;
  amount: Yen;
  description: string;
} & (
  | {
      kind: "card_withdrawal";
      accountExternalId: string | null;
      card: AccountSummary;
      statementMonth: YearMonth;
      basis: WithdrawalBasis;
    }
  | { kind: "recurring"; accountExternalId: string; recurringFlowId: number }
  | { kind: "manual"; accountExternalId: string; manualFlowId: number }
  | {
      kind: "loan_repayment";
      accountExternalId: string;
      categoryMinor: string;
      lastPaymentDate: IsoDate;
      history: SeriesHistory;
    }
  | {
      kind: "income";
      accountExternalId: string;
      categoryMinor: string;
      history: SeriesHistory;
      dips?: PaidMonth[];
    }
  | {
      kind: "periodic";
      accountExternalId: string;
      categoryMinor: string;
      history: SeriesHistory;
      // The other bank of a transfer between two banks.
      transferAccountExternalId: string | null;
    }
);

export type CashEvent = ScheduledFlow & { balanceAfter: Yen };

export type ScopeProjection = {
  effectiveFrom: IsoDate;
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
  withdrawals: { statementMonth: YearMonth; date: IsoDate; amount: Yen; basis: WithdrawalBasis }[];
};

export type CashFlowProjection = {
  from: IsoDate;
  to: IsoDate;
  total: ScopeProjection;
  banks: BankProjection[];
  unmappedCards: UnmappedCard[];
};

// One per bank that falls below its floor. The transfers plus uncovered
// add up to the shortfall.
export type TransferSuggestion = {
  destination: AccountSummary;
  deadline: IsoDate;
  shortfall: Yen;
  transfers: { source: AccountSummary; amount: Yen }[];
  uncovered: Yen;
};

// Projects each bank and the total of all banks over [from, to]. A bank's
// balance is its snapshot at the end of balanceDate, so the flows dated on or
// before balanceDate are already in it. An expected loan repayment has not
// posted, so one dated on or before balanceDate lands on the day after
// instead. An expected income dated on or before balanceDate did not arrive,
// so it is dropped. An expected periodic flow is treated as a loan repayment
// when it leaves the bank and as an income when it reaches it. A standing
// transfer pending on both sides moves money between two banks on one date:
// it leaves one bank and reaches the other as two periodic flows, or, when
// either bank's balanceDate is on or after its date without it, it did not
// happen and moves neither. It shifts money between banks and never changes
// the total, so the total leaves both sides out. A standing transfer pending
// on one side, which the other bank already lists, is a periodic flow of that
// side, which the total counts. Later flows dated before the window start
// fold into startBalance, and the rest are the window's events. The window starts at
// effectiveFrom: `from`, or balanceDate when `from` is earlier. A bank without a snapshot starts at 0 on `from`. The total starts
// at the latest effectiveFrom of its banks. A card withdrawal lands on the
// card's settlement bank. A card without one is listed in unmappedCards, and
// its withdrawals after the latest balanceDate of any bank move the total.
export function projectCashFlow(input: CashFlowInput): CashFlowProjection {
  const { from, to } = input;
  const balanceDates = input.banks.flatMap(({ balanceDate }) =>
    balanceDate === null ? [] : [balanceDate],
  );
  const unmappedFlowsFrom =
    balanceDates.length === 0
      ? from
      : addDays(
          balanceDates.reduce((a, b) => latest(a, b)),
          1,
        );
  const unmappedFlows: ScheduledFlow[] = [];
  const banks = new Map(
    input.banks.map((bank) => {
      const flowsFrom = bank.balanceDate === null ? from : addDays(bank.balanceDate, 1);
      return [
        bank.account.externalId,
        { bank, flowsFrom, flows: scheduledFlowsOf(bank, flowsFrom, to) },
      ];
    }),
  );
  const unmappedCards = new Map<string, UnmappedCard>();

  for (const flow of input.periodicFlows) {
    const bank = banks.get(flow.accountExternalId);
    if (!bank || to < flow.date) continue;
    const date = flow.amount < 0 ? latest(bank.flowsFrom, flow.date) : flow.date;
    if (date < bank.flowsFrom) continue;
    const { accountExternalId, description, categoryMinor, history } = flow;
    bank.flows.push({
      kind: "periodic",
      accountExternalId,
      transferAccountExternalId: null,
      categoryMinor,
      history,
      date,
      amount: flow.amount,
      description,
    });
  }

  // The sides of the standing transfers. Both sides together shift money
  // between banks, so the total leaves them out.
  const moves = new Set<ScheduledFlow>();
  for (const { source, destination, date, amount, pending, history } of input.standingTransfers) {
    const sides = [
      { name: "source", side: source, other: destination, signed: v.parse(yenSchema, -amount) },
      { name: "destination", side: destination, other: source, signed: amount },
    ].filter(({ name }) => pending === "both" || pending === name);
    const flows = sides.flatMap(({ side, other, signed }) => {
      const bank = banks.get(side.accountExternalId);
      if (!bank || to < date) return [];
      const posted = pending === "both" || signed > 0 ? date : latest(bank.flowsFrom, date);
      if (posted < bank.flowsFrom) return [];
      const flow: ScheduledFlow = {
        kind: "periodic",
        accountExternalId: side.accountExternalId,
        transferAccountExternalId: other.accountExternalId,
        categoryMinor: side.categoryMinor,
        history,
        date: posted,
        amount: signed,
        description: side.description,
      };
      return [{ bank, flow }];
    });
    if (flows.length < sides.length) continue;
    for (const { bank, flow } of flows) {
      bank.flows.push(flow);
      if (pending === "both") moves.add(flow);
    }
  }

  const withdrawals = input.cardWithdrawals
    .filter(({ date }) => date <= to)
    .toSorted((a, b) => compare(a.date, b.date) || compare(a.card.externalId, b.card.externalId));
  for (const {
    card,
    settlementBankExternalId,
    statementMonth,
    date,
    amount,
    basis,
  } of withdrawals) {
    const settlement =
      settlementBankExternalId === null ? undefined : banks.get(settlementBankExternalId);
    if (settlement) {
      if (date < settlement.flowsFrom) continue;
      settlement.flows.push({
        kind: "card_withdrawal",
        card,
        statementMonth,
        basis,
        date,
        accountExternalId: settlement.bank.account.externalId,
        amount: v.parse(yenSchema, -amount),
        description: card.name,
      });
    } else {
      if (unmappedFlowsFrom <= date) {
        unmappedFlows.push({
          kind: "card_withdrawal",
          card,
          statementMonth,
          basis,
          date,
          accountExternalId: null,
          amount: v.parse(yenSchema, -amount),
          description: card.name,
        });
      }
      if (from <= date) {
        const unmapped = unmappedCards.get(card.externalId) ?? { card, withdrawals: [] };
        unmapped.withdrawals.push({ statementMonth, date, amount, basis });
        unmappedCards.set(card.externalId, unmapped);
      }
    }
  }

  const projected = [...banks.values()];
  const bankProjections = projected.map(({ bank, flows }) => ({
    account: bank.account,
    balanceDate: bank.balanceDate,
    ...project(
      bank.balance,
      bank.floor,
      bank.balanceDate === null ? from : latest(from, bank.balanceDate),
      flows,
    ),
  }));
  const totalBalance = input.banks.reduce((sum, bank) => sum + bank.balance, 0);
  return {
    from,
    to,
    total: project(
      v.parse(yenSchema, totalBalance),
      input.totalFloor,
      bankProjections.reduce((start, bank) => latest(start, bank.effectiveFrom), from),
      [
        ...projected.flatMap(({ flows }) => flows.filter((flow) => !moves.has(flow))),
        ...unmappedFlows,
      ],
    ),
    banks: bankProjections,
    unmappedCards: [...unmappedCards.values()],
  };
}

// Covers each bank that falls below its floor, earliest deadline first, from
// the spare money of the other banks: how far each one's lowest balance stays
// above its own floor. A shortfall takes from the bank with the most spare
// money first and splits across banks when one is not enough. Each transfer
// spends that much of the donor's spare money, so no donor falls below its
// floor. What no donor can cover is uncovered. The deadline is the day before
// the balance first falls below the floor, or the bank's effectiveFrom if
// that is later.
export function suggestTransfers(projection: CashFlowProjection): TransferSuggestion[] {
  const donors = projection.banks.map((bank) => ({
    account: bank.account,
    spare: Math.max(bank.minBalance - bank.floor, 0),
  }));
  const shortBanks = projection.banks
    .flatMap((bank) =>
      bank.floorBreachDate === null
        ? []
        : [
            {
              account: bank.account,
              shortfall: bank.floor - bank.minBalance,
              deadline: latest(bank.effectiveFrom, addDays(bank.floorBreachDate, -1)),
            },
          ],
    )
    .toSorted(
      (a, b) =>
        compare(a.deadline, b.deadline) || compare(a.account.externalId, b.account.externalId),
    );

  return shortBanks.map(({ account, shortfall, deadline }) => {
    let uncovered = shortfall;
    const transfers: TransferSuggestion["transfers"] = [];
    for (const donor of donors.toSorted(
      (a, b) => b.spare - a.spare || compare(a.account.externalId, b.account.externalId),
    )) {
      if (uncovered === 0 || donor.spare === 0) break;
      const amount = Math.min(donor.spare, uncovered);
      donor.spare -= amount;
      uncovered -= amount;
      transfers.push({ source: donor.account, amount: v.parse(yenSchema, amount) });
    }
    return {
      destination: account,
      deadline,
      shortfall: v.parse(yenSchema, shortfall),
      transfers,
      uncovered: v.parse(yenSchema, uncovered),
    };
  });
}

function scheduledFlowsOf(bank: BankInput, from: IsoDate, to: IsoDate): ScheduledFlow[] {
  const accountExternalId = bank.account.externalId;
  return [
    ...bank.recurringFlows
      .filter((flow) => flow.active)
      .flatMap((flow) =>
        monthlyOccurrences(flow.dayOfMonth, from, to).map((date): ScheduledFlow => ({
          kind: "recurring",
          recurringFlowId: flow.id,
          date,
          accountExternalId,
          amount: flow.amount,
          description: flow.description,
        })),
      ),
    ...bank.manualFlows
      .filter((flow) => from <= flow.date && flow.date <= to)
      .map((flow): ScheduledFlow => ({
        kind: "manual",
        manualFlowId: flow.id,
        date: flow.date,
        accountExternalId,
        amount: flow.amount,
        description: flow.description,
      })),
    ...bank.loanRepayments
      .filter((repayment) => repayment.date <= to)
      .map((repayment): ScheduledFlow => ({
        kind: "loan_repayment",
        categoryMinor: repayment.categoryMinor,
        lastPaymentDate: repayment.lastPaymentDate,
        history: repayment.history,
        date: latest(from, repayment.date),
        accountExternalId,
        amount: v.parse(yenSchema, -repayment.amount),
        description: repayment.description,
      })),
    ...bank.incomes
      .filter((income) => from <= income.date && income.date <= to)
      .map((income): ScheduledFlow => ({
        kind: "income",
        categoryMinor: income.categoryMinor,
        history: income.history,
        ...(income.dips && { dips: income.dips }),
        date: income.date,
        accountExternalId,
        amount: income.amount,
        description: income.description,
      })),
  ];
}

// Walks anchorBalance through `flows`, which all fall after its date.
// Flows dated before effectiveFrom fold into startBalance. Flows on the same
// date apply in ascending amount, so every outflow lands before any inflow and
// the day's lowest balance shows up as an event. The source key breaks the
// remaining ties so the order never depends on input.
function project(
  anchorBalance: Yen,
  floor: Yen,
  effectiveFrom: IsoDate,
  flows: ScheduledFlow[],
): ScopeProjection {
  const ordered = flows.toSorted(
    (a, b) => compare(a.date, b.date) || a.amount - b.amount || compare(sourceKey(a), sourceKey(b)),
  );
  const startBalance = v.parse(
    yenSchema,
    ordered
      .filter((flow) => flow.date < effectiveFrom)
      .reduce((sum: number, flow) => sum + flow.amount, anchorBalance),
  );
  let balance = startBalance;
  let minBalance = startBalance;
  let minDate = effectiveFrom;
  let floorBreachDate = startBalance < floor ? effectiveFrom : null;
  const events: CashEvent[] = [];
  for (const flow of ordered.filter((f) => f.date >= effectiveFrom)) {
    balance = v.parse(yenSchema, balance + flow.amount);
    if (balance < minBalance) {
      minBalance = balance;
      minDate = flow.date;
    }
    if (floorBreachDate === null && balance < floor) floorBreachDate = flow.date;
    events.push({ ...flow, balanceAfter: balance });
  }
  return {
    effectiveFrom,
    startBalance,
    endBalance: balance,
    minBalance,
    minDate,
    floor,
    floorBreachDate,
    events,
  };
}

function sourceKey(flow: ScheduledFlow): string {
  switch (flow.kind) {
    case "card_withdrawal":
      return `card:${flow.card.externalId}:${flow.statementMonth}:${flow.date}`;
    case "recurring":
      return `recurring:${flow.recurringFlowId}`;
    case "manual":
      return `manual:${flow.manualFlowId}`;
    case "loan_repayment":
      return `loan:${flow.accountExternalId}:${flow.categoryMinor}:${flow.description}:${flow.date}`;
    case "income":
      return `income:${flow.accountExternalId}:${flow.categoryMinor}:${flow.description}:${flow.date}:${flow.amount}`;
    case "periodic":
      return `periodic:${flow.accountExternalId}:${flow.categoryMinor}:${flow.description}:${flow.date}:${flow.amount}`;
  }
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function latest(a: IsoDate, b: IsoDate): IsoDate {
  return a < b ? b : a;
}
