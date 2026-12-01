import * as v from "valibot";

export const yenSchema = v.pipe(v.number(), v.safeInteger(), v.brand("Yen"));
export type Yen = v.InferOutput<typeof yenSchema>;

export const isoDateSchema = v.pipe(
  v.string(),
  v.isoDate(),
  v.check(
    (value) => new Date(`${value}T00:00:00Z`).toISOString().startsWith(value),
    "date does not exist in the calendar",
  ),
  v.brand("IsoDate"),
);
export type IsoDate = v.InferOutput<typeof isoDateSchema>;

export const yearMonthSchema = v.pipe(
  v.string(),
  v.regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  v.brand("YearMonth"),
);
export type YearMonth = v.InferOutput<typeof yearMonthSchema>;

export const ACCOUNT_TYPES = ["bank", "card", "securities"] as const;

const nonEmpty = v.pipe(v.string(), v.minLength(1));

export const scrapeResultSchema = v.pipe(
  v.object({
    fetchedAt: v.pipe(v.string(), v.isoTimestamp()),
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
      }),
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
    // The full schedule for every card in accounts: saving it replaces the
    // card's withdrawals dated on or after fetchedAt's date in JST.
    cardWithdrawals: v.array(
      v.object({
        cardAccountExternalId: nonEmpty,
        date: isoDateSchema,
        amount: v.pipe(
          yenSchema,
          v.check((amount) => amount >= 0, "a card withdrawal amount is never negative"),
        ),
        confirmed: v.boolean(),
      }),
    ),
  }),
  v.rawCheck(({ dataset, addIssue }) => {
    if (!dataset.typed) return;
    const result = dataset.value;
    const accountTypes = new Map(result.accounts.map((account) => [account.externalId, account.type]));
    const referenced = [
      ...result.transactions,
      ...result.snapshots,
      ...result.holdings,
    ].map((row) => row.accountExternalId);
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

    const withdrawals = new Set<string>();
    for (const { cardAccountExternalId, date } of result.cardWithdrawals) {
      if (accountTypes.get(cardAccountExternalId) !== "card") {
        addIssue({ message: `card withdrawal account ${cardAccountExternalId} is not a card` });
      }
      const key = `${cardAccountExternalId} ${date}`;
      if (withdrawals.has(key)) {
        addIssue({ message: `duplicate card withdrawal ${key}` });
      }
      withdrawals.add(key);
    }
  }),
);
export type ScrapeResult = v.InferOutput<typeof scrapeResultSchema>;

export type MonthlySummary = {
  month: YearMonth;
  income: Yen;
  expense: Yen;
  net: Yen;
  byCategory: { categoryMajor: string; amount: Yen }[];
};

export type LatestAssets = {
  date: IsoDate;
  total: Yen;
  byCategory: { category: string; amount: Yen }[];
};
