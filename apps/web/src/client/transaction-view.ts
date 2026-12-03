import { addDays, dayInMonth, endOfMonth } from "@asset-dashboard/db/domain/calendar";
import {
  ACCOUNT_TYPES,
  COUNTED_ACCOUNT_TYPES,
  isoDateSchema,
  TRANSACTION_KINDS,
  type AccountRef,
  type AccountType,
  type IsoDate,
  type TransactionKind,
  type TransactionRow,
  type YearMonth,
} from "@asset-dashboard/db/types";
import * as v from "valibot";
import { parseMonth } from "./dates.ts";

// The days the 明細 screen lists: a month, or a range a drill-down names,
// such as a card's billing period.
export type TransactionPeriod =
  | { kind: "month"; month: YearMonth }
  | { kind: "range"; from: IsoDate; to: IsoDate };

// What the list narrows the period's rows to. minor is a minor of category
// and is set only with it. q matches part of the description.
export type TransactionFilters = {
  account: string | null;
  category: string | null;
  minor: string | null;
  kind: TransactionKind | null;
  q: string;
  includeExcluded: boolean;
};

export type TransactionView = { period: TransactionPeriod } & TransactionFilters;

export const NO_FILTERS: TransactionFilters = {
  account: null,
  category: null,
  minor: null,
  kind: null,
  q: "",
  includeExcluded: false,
};

// The longest range GET /api/transactions serves: to within this many days
// of from.
const MAX_RANGE_DAYS = 366;

const kindSchema = v.picklist(TRANSACTION_KINDS);

// The view a URL query names. The URL comes from outside the app, so a value
// that does not parse is dropped, and a query without a period, or with a
// range the API would refuse, shows `fallback`.
export function parseView(params: URLSearchParams, fallback: YearMonth): TransactionView {
  const text = (name: string) => params.get(name) || null;
  const category = text("category");
  const kind = v.safeParse(kindSchema, params.get("kind"));
  return {
    period: periodOf(params) ?? { kind: "month", month: fallback },
    account: text("account"),
    category,
    minor: category === null ? null : text("minor"),
    kind: kind.success ? kind.output : null,
    q: params.get("q") ?? "",
    includeExcluded: params.get("includeExcluded") === "true",
  };
}

function periodOf(params: URLSearchParams): TransactionPeriod | null {
  const month = parseMonth(params.get("month"));
  if (month !== null) return { kind: "month", month };
  const from = v.safeParse(isoDateSchema, params.get("from"));
  const to = v.safeParse(isoDateSchema, params.get("to"));
  if (!from.success || !to.success) return null;
  const range = { from: from.output, to: to.output };
  return range.from <= range.to && range.to <= addDays(range.from, MAX_RANGE_DAYS)
    ? { kind: "range", ...range }
    : null;
}

// The query parseView reads back as `view`, leaving out what is unset.
export function viewQuery(view: TransactionView): string {
  const params = new URLSearchParams();
  if (view.period.kind === "month") {
    params.set("month", view.period.month);
  } else {
    params.set("from", view.period.from);
    params.set("to", view.period.to);
  }
  if (view.account !== null) params.set("account", view.account);
  if (view.category !== null) params.set("category", view.category);
  if (view.category !== null && view.minor !== null) params.set("minor", view.minor);
  if (view.kind !== null) params.set("kind", view.kind);
  if (view.q !== "") params.set("q", view.q);
  if (view.includeExcluded) params.set("includeExcluded", "true");
  return params.toString();
}

// The 明細 screen opened on `period`, narrowed by `filters`. An Href of the
// router, spelled out so the Worker's tests can load this module without the
// DOM.
export function transactionsHref(
  period: TransactionPeriod,
  filters: Partial<TransactionFilters> = {},
): `/transactions?${string}` {
  return `/transactions?${viewQuery({ period, ...NO_FILTERS, ...filters })}`;
}

// The period's rows, 計算対象外 included, so the screen narrows them itself
// and a new filter needs no request.
export function transactionsApiPath(period: TransactionPeriod): string {
  const params = new URLSearchParams(
    period.kind === "month" ? { month: period.month } : { from: period.from, to: period.to },
  );
  params.set("includeExcluded", "true");
  return `/api/transactions?${params.toString()}`;
}

export function periodDays(period: TransactionPeriod): { from: IsoDate; to: IsoDate } {
  if (period.kind === "range") return { from: period.from, to: period.to };
  const from = dayInMonth(period.month, 1);
  return { from, to: endOfMonth(from) };
}

const KIND: Record<TransactionKind, (row: TransactionRow) => boolean> = {
  income: (row) => !row.isTransfer && row.amount > 0,
  expense: (row) => !row.isTransfer && row.amount < 0,
  transfer: (row) => row.isTransfer,
};

// The rows `filters` keep, as GET /api/transactions narrows them: a
// 計算対象外 row shows only with includeExcluded, unless it is a transfer.
export function filterRows(rows: TransactionRow[], filters: TransactionFilters): TransactionRow[] {
  const q = filters.q.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (filters.includeExcluded || !row.excluded || row.isTransfer) &&
      (filters.account === null || row.account.externalId === filters.account) &&
      (filters.category === null || row.categoryMajor === filters.category) &&
      (filters.minor === null || row.categoryMinor === filters.minor) &&
      (filters.kind === null || KIND[filters.kind](row)) &&
      (q === "" || row.description.toLowerCase().includes(q)),
  );
}

// How many filters narrow the list, the description search left out.
export function activeFilterCount(filters: TransactionFilters): number {
  return [filters.account, filters.category, filters.kind].filter((value) => value !== null).length;
}

const COUNTED: ReadonlySet<AccountType> = new Set(COUNTED_ACCOUNT_TYPES);

// Whether a row counts in the totals as the 収支 screen counts it: an income
// or expense, not a transfer, not 計算対象外, of a bank, card or securities
// account.
export function countsInTotals(row: TransactionRow): boolean {
  return !row.isTransfer && !row.excluded && COUNTED.has(row.account.type);
}

export type Totals = { income: number; expense: number; net: number };

// income sums the inflows and expense the outflows of the rows that count,
// so for a whole month the three equal GET /api/summary's.
export function totalsOf(rows: TransactionRow[]): Totals {
  let income = 0;
  let expense = 0;
  for (const row of rows) {
    if (!countsInTotals(row)) continue;
    if (row.amount > 0) income += row.amount;
    else expense -= row.amount;
  }
  return { income, expense, net: income - expense };
}

export type Day = { date: IsoDate; rows: TransactionRow[] };

// Rows newest first, as the API orders them, in one group per date.
export function byDay(rows: TransactionRow[]): Day[] {
  const days: Day[] = [];
  for (const row of rows) {
    const last = days.at(-1);
    if (last?.date === row.date) last.rows.push(row);
    else days.push({ date: row.date, rows: [row] });
  }
  return days;
}

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  bank: "銀行",
  card: "カード",
  securities: "証券",
  wallet: "財布",
  emoney: "電子マネー",
  point: "ポイント",
  ecommerce: "通販",
  crypto: "暗号資産",
  pension: "年金",
  mobile: "携帯",
  service: "サービス",
  other: "その他",
};

export type AccountGroup = { type: AccountType; label: string; accounts: AccountRef[] };

const collator = new Intl.Collator("ja");

// The accounts of `rows` by kind, banks, cards and securities first, each
// kind by name.
export function accountGroups(rows: TransactionRow[]): AccountGroup[] {
  const accounts = new Map(rows.map((row) => [row.account.externalId, row.account]));
  return ACCOUNT_TYPES.flatMap((type) => {
    const ofType = [...accounts.values()]
      .filter((account) => account.type === type)
      .toSorted((a, b) => collator.compare(a.name, b.name));
    return ofType.length === 0
      ? []
      : [{ type, label: ACCOUNT_TYPE_LABELS[type], accounts: ofType }];
  });
}

export type CategoryOption = { major: string; minors: string[] };

// The major categories of `rows`, the one with the most rows first, each
// with its minors by name.
export function categoryOptions(rows: TransactionRow[]): CategoryOption[] {
  const majors = new Map<string, { count: number; minors: Set<string> }>();
  for (const row of rows) {
    const major = majors.get(row.categoryMajor) ?? { count: 0, minors: new Set() };
    major.count += 1;
    if (row.categoryMinor !== null) major.minors.add(row.categoryMinor);
    majors.set(row.categoryMajor, major);
  }
  return [...majors]
    .toSorted(([a, x], [b, y]) => y.count - x.count || collator.compare(a, b))
    .map(([major, { minors }]) => ({ major, minors: [...minors].toSorted(collator.compare) }));
}
