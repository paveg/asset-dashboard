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
  }),
  v.rawCheck(({ dataset, addIssue }) => {
    if (!dataset.typed) return;
    const result = dataset.value;
    const known = new Set(result.accounts.map((account) => account.externalId));
    const referenced = [...result.transactions, ...result.snapshots].map(
      (row) => row.accountExternalId,
    );
    for (const accountExternalId of new Set(referenced)) {
      if (!known.has(accountExternalId)) {
        addIssue({ message: `unknown account ${accountExternalId}` });
      }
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
