import * as v from "valibot";

export const yenSchema = v.pipe(v.number(), v.safeInteger(), v.brand("Yen"));
export type Yen = v.InferOutput<typeof yenSchema>;

export const isoDateSchema = v.pipe(
  v.string(),
  v.isoDate(),
  v.check(isCalendarDate, "date does not exist in the calendar"),
  v.brand("IsoDate"),
);
export type IsoDate = v.InferOutput<typeof isoDateSchema>;

// isoTimestamp also admits an offset without minutes ("+09"), which Date
// cannot parse, and a day past the month's end, which Date rolls into the
// next month.
const timestampSchema = v.pipe(
  v.string(),
  v.isoTimestamp(),
  v.check(
    (value) => !Number.isNaN(Date.parse(value)) && isCalendarDate(value.slice(0, 10)),
    "timestamp must name a real instant",
  ),
);

function isCalendarDate(value: string): boolean {
  const instant = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(instant.getTime()) && instant.toISOString().startsWith(value);
}

export const yearMonthSchema = v.pipe(
  v.string(),
  v.regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  v.brand("YearMonth"),
);
export type YearMonth = v.InferOutput<typeof yearMonthSchema>;

// The kind of each account, from the category MoneyForward lists it under.
// other is a category this list does not name yet.
export const ACCOUNT_TYPES = [
  "bank",
  "card",
  "securities",
  "wallet",
  "emoney",
  "point",
  "ecommerce",
  "crypto",
  "pension",
  "mobile",
  "service",
  "other",
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

// The account types the totals, the balances and the forecast read. Every
// other account is kept only as a copy of MoneyForward's 明細.
export const COUNTED_ACCOUNT_TYPES = [
  "bank",
  "card",
  "securities",
] as const satisfies AccountType[];

const nonEmpty = v.pipe(v.string(), v.minLength(1));

// One row of the liability list. Two rows may share every label: two cards
// from one issuer can both read ご利用残高.
const liabilityItemSchema = v.object({
  category: nonEmpty,
  name: nonEmpty,
  institution: nonEmpty,
  amount: yenSchema,
});
export type LiabilityItem = v.InferOutput<typeof liabilityItemSchema>;

export const scrapeResultSchema = v.pipe(
  v.object({
    fetchedAt: timestampSchema,
    accounts: v.array(
      v.object({
        externalId: nonEmpty,
        name: nonEmpty,
        institution: nonEmpty,
        type: v.picklist(ACCOUNT_TYPES),
      }),
    ),
    transactions: v.array(
      v.object({
        externalId: nonEmpty,
        accountExternalId: nonEmpty,
        date: isoDateSchema,
        amount: yenSchema,
        categoryMajor: nonEmpty,
        categoryMinor: v.nullable(nonEmpty),
        description: v.string(),
        isTransfer: v.boolean(),
        // MoneyForward's 計算対象外: left out of its totals. Absent from a
        // crawler that predates it, which leaves a stored row's flag as it
        // is and stores a new row as counted.
        excluded: v.optional(v.boolean()),
        // The other side of a transfer, when it is a known account.
        counterpartAccountExternalId: v.nullable(nonEmpty),
      }),
    ),
    // The /cf periods whose rows the result lists in full, for the accounts
    // their rows can be told apart by. A stored transaction of one of these
    // accounts, dated in one of these periods, that the result leaves out is
    // gone from MoneyForward. Empty when the result read no /cf period.
    cashFlowCoverage: v.optional(
      v.object({
        accountExternalIds: v.array(nonEmpty),
        periods: v.array(
          v.pipe(
            v.object({ start: isoDateSchema, end: isoDateSchema }),
            v.check(({ start, end }) => start <= end, "a period ends on or after its start"),
          ),
        ),
      }),
      { accountExternalIds: [], periods: [] },
    ),
    snapshots: v.array(
      v.object({
        accountExternalId: nonEmpty,
        date: isoDateSchema,
        category: nonEmpty,
        amount: yenSchema,
      }),
    ),
    holdings: v.array(
      v.object({
        externalId: nonEmpty,
        accountExternalId: nonEmpty,
        name: nonEmpty,
        kind: nonEmpty,
      }),
    ),
    holdingSnapshots: v.array(
      v.object({
        holdingExternalId: nonEmpty,
        date: isoDateSchema,
        value: yenSchema,
        cost: yenSchema,
        dailyChange: v.nullable(yenSchema),
      }),
    ),
    // One entry per billing statement. For every card in accounts, the
    // result lists each statement withdrawn on or after fetchedAt's date in
    // JST, so a stored statement in that range that is missing here is gone.
    cardWithdrawals: v.array(
      v.object({
        cardAccountExternalId: nonEmpty,
        statementMonth: yearMonthSchema,
        date: isoDateSchema,
        amount: v.pipe(
          yenSchema,
          v.check((amount) => amount >= 0, "a card withdrawal amount is never negative"),
        ),
        confirmed: v.boolean(),
      }),
    ),
    // Each category total on each date the asset history page lists. Every
    // date listed here carries all of its categories.
    assetHistory: v.array(
      v.object({
        date: isoDateSchema,
        category: nonEmpty,
        amount: yenSchema,
      }),
    ),
    // The whole liability list MoneyForward shows on the date of the run, in
    // page order. An empty list means nothing is owed that day. null means
    // this result carries no list, and the stored ones stay as they are.
    liabilities: v.nullable(
      v.object({
        date: isoDateSchema,
        items: v.array(liabilityItemSchema),
      }),
    ),
  }),
  v.rawCheck(({ dataset, addIssue }) => {
    if (!dataset.typed) return;
    const result = dataset.value;
    const accountTypes = new Map(
      result.accounts.map((account) => [account.externalId, account.type]),
    );
    const referenced = [
      ...[...result.transactions, ...result.snapshots, ...result.holdings].map(
        (row) => row.accountExternalId,
      ),
      ...result.transactions.flatMap((row) =>
        row.counterpartAccountExternalId === null ? [] : [row.counterpartAccountExternalId],
      ),
      ...result.cashFlowCoverage.accountExternalIds,
    ];
    for (const accountExternalId of new Set(referenced)) {
      if (!accountTypes.has(accountExternalId)) {
        addIssue({ message: `unknown account ${accountExternalId}` });
      }
    }

    const holdings = new Set(result.holdings.map((holding) => holding.externalId));
    const snapshotHoldings = result.holdingSnapshots.map((row) => row.holdingExternalId);
    for (const holdingExternalId of new Set(snapshotHoldings)) {
      if (!holdings.has(holdingExternalId)) {
        addIssue({ message: `unknown holding ${holdingExternalId}` });
      }
    }

    const statements = new Set<string>();
    for (const { cardAccountExternalId, statementMonth } of result.cardWithdrawals) {
      if (accountTypes.get(cardAccountExternalId) !== "card") {
        addIssue({ message: `card withdrawal account ${cardAccountExternalId} is not a card` });
      }
      const key = `${cardAccountExternalId} ${statementMonth}`;
      if (statements.has(key)) {
        addIssue({ message: `duplicate card statement ${key}` });
      }
      statements.add(key);
    }

    const historyKeys = new Set<string>();
    for (const { date, category } of result.assetHistory) {
      const key = `${date} ${category}`;
      if (historyKeys.has(key)) addIssue({ message: `duplicate asset history ${key}` });
      historyKeys.add(key);
    }
  }),
);
export type ScrapeResult = v.InferOutput<typeof scrapeResultSchema>;

const flowAmountSchema = v.pipe(
  yenSchema,
  v.check((amount) => amount !== 0, "a flow amount is never zero"),
);

// A day past the end of a month means that month's last day, so 31 is the
// month end everywhere.
const dayOfMonthSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(31));

export const WITHDRAWAL_MONTH_OFFSETS = [1, 2] as const;
export type WithdrawalMonthOffset = (typeof WITHDRAWAL_MONTH_OFFSETS)[number];

// Spending from the day after one closing day through the next is withdrawn
// on withdrawalDay, withdrawalMonthOffset months after the closing month.
export const billingRuleSchema = v.object({
  closingDay: dayOfMonthSchema,
  withdrawalDay: dayOfMonthSchema,
  withdrawalMonthOffset: v.picklist(WITHDRAWAL_MONTH_OFFSETS),
});
export type BillingRule = v.InferOutput<typeof billingRuleSchema>;

// PUT replaces the whole setting, so a body without billing clears the rule.
export const cardSettlementInputSchema = v.object({
  bankExternalId: nonEmpty,
  billing: v.optional(v.nullable(billingRuleSchema), null),
});
export type CardSettlementInput = v.InferOutput<typeof cardSettlementInputSchema>;

// A configured bank is set on 設定. A derived one is the bank that last paid
// the card by transfer, used until a bank is configured.
export type SettlementBank = { externalId: string; source: "configured" | "derived" };

// How the forecast withdraws a card's spending. A configured rule is set on
// 設定. An inferred one explains matchedMonths of the checkedMonths latest
// withdrawals. When earliestClosingDay is set, the closing day lies anywhere
// from it through rule.closingDay, the latest. A card whose withdrawals keep
// a day but fit no single rule is expected at the largest of its latest
// `months` withdrawals each month. The rest stay out of the forecast, for
// `reason`.
export type BillingSource =
  | { source: "configured"; rule: BillingRule }
  | {
      source: "inferred";
      rule: BillingRule;
      earliestClosingDay: number | null;
      matchedMonths: number;
      checkedMonths: number;
    }
  | {
      source: "recent";
      withdrawalDay: number;
      amount: Yen;
      months: number;
      reason: "mismatch" | "ambiguous";
    }
  | {
      source: "none";
      reason: "unused" | "no-settlement-bank" | "few-withdrawals" | "irregular-day";
    };

// Every card, with a null bank where none is set or derived yet.
export type CardSettlementRow = {
  card: AccountSummary;
  bank: SettlementBank | null;
  billing: BillingSource;
};

// A card the forecast leaves out though it was used lately.
export type ExcludedCard = {
  card: AccountSummary;
  reason: Exclude<Extract<BillingSource, { source: "none" }>["reason"], "unused">;
};

export const recurringFlowInputSchema = v.object({
  accountExternalId: nonEmpty,
  dayOfMonth: dayOfMonthSchema,
  amount: flowAmountSchema,
  description: nonEmpty,
  active: v.optional(v.boolean(), true),
});
export type RecurringFlowInput = v.InferOutput<typeof recurringFlowInputSchema>;
export type RecurringFlowRow = RecurringFlowInput & { id: number };

export const manualFlowInputSchema = v.object({
  accountExternalId: nonEmpty,
  date: isoDateSchema,
  amount: flowAmountSchema,
  description: nonEmpty,
});
export type ManualFlowInput = v.InferOutput<typeof manualFlowInputSchema>;
export type ManualFlowRow = ManualFlowInput & { id: number };

export const balanceFloorInputSchema = v.variant("scope", [
  v.object({
    scope: v.literal("total"),
    floor: v.pipe(
      yenSchema,
      v.check((amount) => amount >= 0),
    ),
  }),
  v.object({ scope: v.literal("account"), accountExternalId: nonEmpty, floor: yenSchema }),
]);
export type BalanceFloorInput = v.InferOutput<typeof balanceFloorInputSchema>;

// One month's income and expense, transfers left out. income sums the
// inflows and expense the outflows, so a refund adds to income. net is
// income minus expense.
export type CashflowMonth = {
  month: YearMonth;
  income: Yen;
  expense: Yen;
  net: Yen;
};

// byCategory nets each category, so a refund lowers its category's
// spending, and its amounts add up to net. A category is a major category,
// except MoneyForward's income category, which splits by its minor
// categories: categoryMinor is null for every other major, and for income
// without a minor. Rows run from the largest outflow to the largest inflow.
export type MonthlySummary = CashflowMonth & {
  byCategory: { categoryMajor: string; categoryMinor: string | null; amount: Yen }[];
};

export const TRANSACTION_KINDS = ["income", "expense", "transfer"] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

// What a 明細 list may narrow its days, from through to, to. category is a
// major category. q matches part of the description. Without
// includeExcluded, a 計算対象外 row is left out unless it is a transfer,
// which MoneyForward leaves out of its totals either way.
export type TransactionFilter = {
  from: IsoDate;
  to: IsoDate;
  account?: string;
  category?: string;
  kind?: TransactionKind;
  q?: string;
  includeExcluded: boolean;
};

export type AccountRef = { externalId: string; name: string; type: AccountType };

export type TransactionRow = {
  externalId: string;
  date: IsoDate;
  amount: Yen;
  description: string;
  categoryMajor: string;
  categoryMinor: string | null;
  isTransfer: boolean;
  excluded: boolean;
  account: AccountRef;
  counterpart: AccountRef | null;
};

// MoneyForward's 明細 from through to, newest first. moneyforwardUrl opens
// the month of from on MoneyForward's /cf. readAt is how old the copy of
// these days is: the oldest of their last reads (see cashFlowReads), the
// days after today left out, as they hold no 明細 yet. It is null when one
// of the days was never read, or when every day is after today.
export type TransactionList = {
  from: IsoDate;
  to: IsoDate;
  moneyforwardUrl: string;
  readAt: string | null;
  transactions: TransactionRow[];
};

// date is the newest snapshot date summed and oldestDate the oldest.
export type LatestAssets = {
  date: IsoDate;
  oldestDate: IsoDate;
  total: Yen;
  byCategory: { category: string; amount: Yen }[];
};

export type AccountSummary = { externalId: string; name: string; institution: string };

export type HoldingsSummary = {
  date: IsoDate;
  total: { value: Yen; cost: Yen; gain: Yen; gainRate: number | null; dailyChange: Yen | null };
  holdings: {
    externalId: string;
    name: string;
    kind: string;
    account: AccountSummary;
    date: IsoDate;
    value: Yen;
    cost: Yen;
    gain: Yen;
    gainRate: number | null;
    dailyChange: Yen | null;
    weight: number;
  }[];
};

export type InvestmentHistoryPoint = {
  month: YearMonth;
  date: IsoDate;
  oldestDate: IsoDate;
  value: Yen;
  cost: Yen;
};

// date is the month's latest date in the asset history. byCategory lists
// that date's categories largest first, and total is their sum.
export type NetWorthHistoryPoint = {
  month: YearMonth;
  date: IsoDate;
  total: Yen;
  byCategory: { category: string; amount: Yen }[];
};

// Both sides of the balance sheet, each from its own latest date. A side with
// nothing stored has no date and a total of 0.
export type BalanceSheet = {
  assets: {
    date: IsoDate | null;
    total: Yen;
    byCategory: { category: string; amount: Yen }[];
  };
  liabilities: {
    date: IsoDate | null;
    total: Yen;
    byCategory: {
      category: string;
      total: Yen;
      items: { name: string; institution: string; amount: Yen }[];
    }[];
  };
  netWorth: Yen;
};
