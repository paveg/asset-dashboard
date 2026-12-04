import { moneyforwardMonthUrl } from "@asset-dashboard/db/domain/moneyforward";
import type { TransactionList, TransactionRow, YearMonth } from "@asset-dashboard/db/types";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Inbox,
  Search,
  SearchX,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import { useApi } from "../api.ts";
import {
  currentMonth,
  formatAge,
  formatDate,
  formatDay,
  formatDayWithWeekday,
  formatJstTime,
  formatMonth,
  monthOf,
  shiftMonth,
} from "../dates.ts";
import { toneOf, type Tone } from "../money.ts";
import { navigate, replace, useSearch } from "../router.ts";
import {
  accountGroups,
  activeFilterCount,
  ACCOUNT_TYPE_LABELS,
  byDay,
  categoryOptions,
  countsInTotals,
  filterRows,
  NO_FILTERS,
  parseView,
  periodDays,
  totalsOf,
  transactionsApiPath,
  viewQuery,
  type TransactionFilters,
  type TransactionPeriod,
  type TransactionView,
} from "../transaction-view.ts";
import {
  Amount,
  Card,
  InfoButton,
  LoadError,
  MonthButton,
  NativeSelect,
  Notice,
  RangeSwitch,
  Skeleton,
  TextSkeleton,
  Tip,
} from "../ui.tsx";

// A copy older than this is marked stale.
const STALE_MS = 24 * 60 * 60 * 1000;

// A filter that changes as the reader types replaces the history entry, so
// back leaves the screen instead of undoing a keystroke.
function show(view: TransactionView, mode: "push" | "replace" = "push") {
  const href = `/transactions?${viewQuery(view)}` as const;
  if (mode === "push") navigate(href);
  else replace(href);
}

// The time now, again each minute, so an age on screen keeps up.
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

// MoneyForward's 明細, read only. The URL holds the period and every filter,
// so a drill-down from another screen is a link. The period's rows load once
// and every filter narrows them in place.
export function Transactions() {
  const search = useSearch();
  const fallback = currentMonth();
  const view = useMemo(() => parseView(new URLSearchParams(search), fallback), [search, fallback]);
  const query = viewQuery(view);

  useEffect(() => {
    if (search !== `?${query}`) replace(`/transactions?${query}`);
  }, [search, query]);

  const setFilters = (filters: Partial<TransactionFilters>, mode?: "push" | "replace") =>
    show({ ...view, ...filters }, mode);

  const list = useApi<TransactionList>(transactionsApiPath(view.period));
  const [held, setHeld] = useState<TransactionList | null>(null);
  if (list.status === "ready" && held !== list.data) setHeld(list.data);
  const data = list.status === "error" ? null : held;
  const fade = list.status === "loading" && held !== null ? "opacity-60" : "";

  const rows = useMemo(
    () => (data === null ? [] : filterRows(data.transactions, view)),
    [data, view],
  );
  const shownRows = useDeferredValue(rows);

  return (
    <>
      <PeriodHeading period={view.period} onPeriod={(period) => show({ ...view, period })} />
      <div className="-mt-1 flex min-h-10 items-center justify-between gap-2 md:-mt-2">
        {data === null ? (
          list.status === "loading" && <Skeleton className="h-8 w-56 rounded-full" />
        ) : (
          <Freshness readAt={data.readAt} />
        )}
        <a
          href={moneyforwardMonthUrl(monthOf(periodDays(view.period).from))}
          target="_blank"
          rel="noreferrer"
          aria-label="MoneyForward で開く"
          className="ml-auto flex h-10 shrink-0 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-[13px] text-accent hover:border-muted"
        >
          <span className="hidden sm:inline">MoneyForward で開く</span>
          <span className="sm:hidden">MFで開く</span>
          <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
        </a>
      </div>
      <Totals rows={data === null ? null : rows} fade={fade} />
      <Filters
        view={view}
        rows={data?.transactions ?? []}
        onChange={setFilters}
        onClear={() => show({ ...view, ...NO_FILTERS })}
      />
      {list.status === "error" ? (
        <Card label="明細">
          <LoadError retry={list.retry} />
        </Card>
      ) : data === null ? (
        <ListSkeleton />
      ) : (
        <DayList
          rows={shownRows}
          empty={data.transactions.length === 0}
          className={fade}
          onClear={() => show({ ...view, ...NO_FILTERS })}
        />
      )}
    </>
  );
}

function PeriodHeading({
  period,
  onPeriod,
}: {
  period: TransactionPeriod;
  onPeriod: (period: TransactionPeriod) => void;
}) {
  if (period.kind === "range") {
    const { from, to } = period;
    const sameYear = from.slice(0, 4) === to.slice(0, 4);
    return (
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="num m-0 text-lg font-bold md:text-[22px]">
          {sameYear ? `${from.slice(0, 4)}/${formatDay(from)}` : formatDate(from)}〜
          {sameYear ? formatDay(to) : formatDate(to)}
        </h1>
        <Tip
          content="月で表示"
          render={
            <button
              type="button"
              aria-label="期間を解除して月で表示"
              onClick={() => onPeriod({ kind: "month", month: monthOf(to) })}
              className="grid size-10 cursor-pointer place-items-center rounded-[10px] text-muted hover:bg-surface hover:text-ink"
            />
          }
        >
          <X size={18} strokeWidth={1.75} aria-hidden />
        </Tip>
      </div>
    );
  }
  const { month } = period;
  const previous = shiftMonth(month, -1);
  const latest = month >= currentMonth();
  const go = (next: YearMonth) => onPeriod({ kind: "month", month: next });
  return (
    <div className="flex items-center gap-2">
      <MonthButton label="前の月" disabled={previous === month} onClick={() => go(previous)}>
        <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
      </MonthButton>
      <h1 className="m-0 px-2 text-[22px] font-bold">{formatMonth(month, true)}</h1>
      <MonthButton label="次の月" disabled={latest} onClick={() => go(shiftMonth(month, 1))}>
        <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
      </MonthButton>
    </div>
  );
}

// How old the copy of the period's 明細 is, so a reader at night knows: when
// its days were last read from MoneyForward, the oldest of them when they
// differ. A period with a day never read has no age to show. It stays one
// line, as tall as its skeleton whatever the font; a phone drops the words
// the tip repeats, so the age still fits.
function Freshness({ readAt }: { readAt: string | null }) {
  const now = useNow();
  const stale = readAt !== null && now.getTime() - Date.parse(readAt) > STALE_MS;
  return (
    <Tip
      content="この期間の明細を MoneyForward から読み込んだ日時。日によって違うときは最も古い日時です。ここは読み取り専用の写しです"
      className={`flex h-8 min-w-0 items-center gap-1.5 rounded-full border px-3 text-xs ${
        stale ? "border-loss/40 text-loss" : "border-border bg-surface text-muted"
      }`}
    >
      <Clock size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
      <span className="truncate">
        {readAt === null ? (
          "読み込んだ記録がありません"
        ) : (
          <>
            <span className="num font-semibold text-ink">{formatJstTime(readAt)}</span>
            <span className="hidden sm:inline"> 時点の写し </span>（{formatAge(readAt, now)}）
          </>
        )}
      </span>
    </Tip>
  );
}

function Totals({ rows, fade }: { rows: TransactionRow[] | null; fade: string }) {
  const totals = rows === null ? null : totalsOf(rows);
  return (
    <Card label="合計" className={`gap-2 py-4 md:py-4 ${fade}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted">表示中の明細の合計</span>
        <InfoButton label="合計の対象">
          銀行・カード・証券口座の入出金だけを数えます。振替と計算対象外は数えません。絞り込みがなければ収支の画面と同じ額です
        </InfoButton>
      </div>
      <dl className="m-0 grid grid-cols-3 gap-3">
        <Figure label="入金">
          {totals === null ? <Blank /> : <Amount value={totals.income} />}
        </Figure>
        <Figure label="出金">
          {totals === null ? <Blank /> : <Amount value={totals.expense} />}
        </Figure>
        <Figure label="差引">
          {totals === null ? (
            <Blank />
          ) : (
            <Amount value={totals.net} sign="always" tone={toneOf(totals.net, "outcome")} />
          )}
        </Figure>
      </dl>
    </Card>
  );
}

function Blank() {
  return <span className="text-muted">—</span>;
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="m-0 text-[15px] font-semibold md:text-xl">{children}</dd>
    </div>
  );
}

const KIND_OPTIONS = [
  { key: "all", label: "すべて" },
  { key: "income", label: "入金" },
  { key: "expense", label: "出金" },
  { key: "transfer", label: "振替" },
] as const;

const control =
  "h-10 min-w-0 rounded-[10px] border border-border bg-surface px-3 text-[13px] text-ink";

// A phone shows the search and a button that opens the rest; a desktop
// shows everything in one row.
function Filters({
  view,
  rows,
  onChange,
  onClear,
}: {
  view: TransactionView;
  rows: TransactionRow[];
  onChange: (filters: Partial<TransactionFilters>, mode?: "push" | "replace") => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const count = activeFilterCount(view);
  const groups = accountGroups(rows);
  const categories = categoryOptions(rows);
  const accountName = groups
    .flatMap((group) => group.accounts)
    .find((account) => account.externalId === view.account)?.name;
  const minors = categories.find((option) => option.major === view.category)?.minors ?? [];
  const minorKnown = view.minor === null || minors.includes(view.minor.name);
  // The panel's filters show as chips on a phone while it is closed. A
  // drill-down's counted, billed and ids have no control in the panel, so
  // their chips show everywhere.
  const chips = [
    !open &&
      view.account !== null && {
        key: "account",
        label: accountName ?? "選択中の口座",
        clear: { account: null },
        panel: true,
      },
    !open &&
      view.category !== null && {
        key: "category",
        label:
          view.minor === null ? view.category : `${view.category} / ${minorLabel(view.minor.name)}`,
        clear: { category: null, minor: null },
        panel: true,
      },
    !open &&
      view.kind !== null && {
        key: "kind",
        label: KIND_OPTIONS.find((option) => option.key === view.kind)?.label ?? view.kind,
        clear: { kind: null },
        panel: true,
      },
    view.counted && {
      key: "counted",
      label: "収支に数える明細",
      clear: { counted: false },
      panel: false,
    },
    view.billed && {
      key: "billed",
      label: "カードの請求に入る明細",
      clear: { billed: false },
      panel: false,
    },
    view.ids !== null && {
      key: "ids",
      label: `見込みの元の${view.ids.length}件`,
      clear: { ids: null },
      panel: false,
    },
  ].filter((chip) => chip !== false);

  return (
    <section aria-label="絞り込み" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-0 grow basis-48 items-center">
          <Search
            size={16}
            strokeWidth={1.75}
            aria-hidden
            className="pointer-events-none absolute left-3 text-muted"
          />
          <span className="sr-only">内容で検索</span>
          <input
            type="search"
            value={view.q}
            maxLength={100}
            placeholder="内容で検索"
            onChange={(event) => onChange({ q: event.target.value }, "replace")}
            className={`${control} w-full pl-9`}
          />
        </label>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="transaction-filters"
          onClick={() => setOpen(!open)}
          className="flex h-10 cursor-pointer items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-[13px] md:hidden"
        >
          <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />
          絞り込み
          {count > 0 && (
            <span className="num grid size-5 place-items-center rounded-full bg-accent text-[11px] text-surface">
              {count}
            </span>
          )}
        </button>
        <div
          id="transaction-filters"
          className={`${open ? "grid" : "hidden"} w-full grid-cols-2 gap-2 md:flex md:w-auto md:flex-wrap md:items-center`}
        >
          <NativeSelect
            label="口座"
            value={view.account ?? ""}
            onChange={(value) => onChange({ account: value || null })}
            className="col-span-2 md:w-52"
          >
            <option value="">すべての口座</option>
            {view.account !== null && accountName === undefined && (
              <option value={view.account}>選択中の口座</option>
            )}
            {groups.map((group) => (
              <optgroup key={group.type} label={group.label}>
                {group.accounts.map((account) => (
                  <option key={account.externalId} value={account.externalId}>
                    {account.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </NativeSelect>
          <NativeSelect
            label="大項目"
            value={view.category ?? ""}
            onChange={(value) => onChange({ category: value || null, minor: null })}
            className={`${view.category === null ? "col-span-2" : ""} md:w-40`}
          >
            <option value="">すべての大項目</option>
            {view.category !== null &&
              !categories.some((option) => option.major === view.category) && (
                <option value={view.category}>{view.category}</option>
              )}
            {categories.map((option) => (
              <option key={option.major} value={option.major}>
                {option.major}
              </option>
            ))}
          </NativeSelect>
          {/* An option's value is a string, so a minor goes in as JSON, which
              tells null, the rows without one, from every name. */}
          {view.category !== null && (
            <NativeSelect
              label="中項目"
              value={view.minor === null ? "" : JSON.stringify(view.minor.name)}
              onChange={(value) =>
                onChange({ minor: value === "" ? null : { name: JSON.parse(value) } })
              }
              className="md:w-40"
            >
              <option value="">すべての中項目</option>
              {view.minor !== null && !minorKnown && (
                <option value={JSON.stringify(view.minor.name)}>
                  {minorLabel(view.minor.name)}
                </option>
              )}
              {minors.map((minor) => (
                <option key={JSON.stringify(minor)} value={JSON.stringify(minor)}>
                  {minorLabel(minor)}
                </option>
              ))}
            </NativeSelect>
          )}
          <div className="col-span-2 flex">
            <RangeSwitch
              label="種類"
              options={KIND_OPTIONS}
              value={view.kind ?? "all"}
              onChange={(key) => onChange({ kind: key === "all" ? null : key })}
            />
          </div>
          <Switch
            checked={view.includeExcluded}
            onChange={(includeExcluded) => onChange({ includeExcluded })}
          >
            計算対象外も表示
          </Switch>
          {(count > 0 || view.q !== "" || view.includeExcluded) && (
            <button
              type="button"
              onClick={onClear}
              className="col-span-2 h-10 cursor-pointer justify-self-start rounded-[10px] px-3 text-[13px] text-accent hover:bg-surface md:col-span-1"
            >
              条件をクリア
            </button>
          )}
        </div>
      </div>
      {chips.length > 0 && (
        <ul
          className={`m-0 flex list-none flex-wrap gap-1.5 p-0 ${chips.every((chip) => chip.panel) ? "md:hidden" : ""}`}
        >
          {chips.map((chip) => (
            <li key={chip.key} className={chip.panel ? "md:hidden" : ""}>
              <button
                type="button"
                aria-label={`${chip.label}の絞り込みを外す`}
                onClick={() => onChange(chip.clear)}
                className="flex h-8 max-w-60 cursor-pointer items-center gap-1 rounded-full border border-border bg-surface pr-2 pl-3 text-xs"
              >
                <span className="truncate">{chip.label}</span>
                <X size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function minorLabel(minor: string | null): string {
  return minor ?? "中項目なし";
}

function Switch({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="col-span-2 flex h-10 cursor-pointer items-center gap-2 px-1 text-[13px] md:col-span-1">
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="flex h-5 w-9 shrink-0 items-center rounded-full bg-track px-0.5 transition-colors peer-checked:bg-accent peer-checked:*:translate-x-4 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
      >
        <span className="size-4 rounded-full bg-surface shadow-xs transition-transform" />
      </span>
      {children}
    </label>
  );
}

// The list's frame with a screenful of rows, each as tall as a Row.
function ListSkeleton() {
  return (
    <section
      aria-label="明細"
      aria-busy
      className="overflow-clip rounded-2xl border border-border bg-surface"
    >
      <div className="px-5 pt-3 pb-1 text-xs">
        <TextSkeleton sample="00件" />
      </div>
      <DaySkeleton rows={2} />
      <DaySkeleton rows={3} />
      <DaySkeleton rows={4} />
    </section>
  );
}

function DaySkeleton({ rows }: { rows: number }) {
  return (
    <div>
      <div className="border-y border-border bg-bg px-5 py-1.5 text-xs">
        <TextSkeleton sample="00/00（月）" className="num font-semibold" />
      </div>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b border-border px-5 py-2.5 last:border-b-0"
        >
          <span className="flex flex-col gap-0.5">
            <TextSkeleton sample="明細の内容" className="text-sm" />
            <TextSkeleton sample="大項目 / 中項目  口座の名前" className="text-xs" />
          </span>
          <TextSkeleton sample="−¥00,000" className="num text-[15px] font-semibold" />
        </div>
      ))}
    </div>
  );
}

// Each day, newest first, under its date. A day off screen skips layout and
// paint, so a month of a few hundred rows scrolls smoothly.
function DayList({
  rows,
  empty,
  className,
  onClear,
}: {
  rows: TransactionRow[];
  empty: boolean;
  className: string;
  onClear: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (empty) {
    return (
      <Card label="明細" className={className}>
        <Notice icon={Inbox}>この期間の明細はありません</Notice>
      </Card>
    );
  }
  if (rows.length === 0) {
    return (
      <Card label="明細" className={`flex-row flex-wrap items-center gap-2 ${className}`}>
        <Notice icon={SearchX}>条件に合う明細はありません</Notice>
        <button
          type="button"
          onClick={onClear}
          className="h-8 cursor-pointer rounded-lg px-2 text-[13px] text-accent hover:bg-bg"
        >
          条件をクリア
        </button>
      </Card>
    );
  }
  return (
    <section
      aria-label="明細"
      className={`overflow-clip rounded-2xl border border-border bg-surface ${className}`}
    >
      <div className="px-5 pt-3 pb-1 text-xs text-muted">
        <span className="num">{rows.length}</span>件
      </div>
      {byDay(rows).map((day) => (
        <section
          key={day.date}
          aria-label={formatDayWithWeekday(day.date)}
          className="[content-visibility:auto]"
          style={{ containIntrinsicSize: `auto ${36 + day.rows.length * 61}px` }}
        >
          <h2 className="num sticky top-0 z-10 m-0 border-y border-border bg-bg px-5 py-1.5 text-xs font-semibold text-muted">
            {formatDayWithWeekday(day.date)}
          </h2>
          <ul className="m-0 list-none p-0">
            {day.rows.map((row) => (
              <Row
                key={row.externalId}
                row={row}
                open={open === row.externalId}
                onToggle={() => setOpen(open === row.externalId ? null : row.externalId)}
              />
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

function amountTone(row: TransactionRow): Tone {
  if (row.isTransfer || row.excluded) return "muted";
  return row.amount > 0 ? "gain" : "ink";
}

function categoryOf(row: TransactionRow): string {
  return row.categoryMinor === null
    ? row.categoryMajor
    : `${row.categoryMajor} / ${row.categoryMinor}`;
}

// Why a row is left out of the totals, or null when it counts.
function uncountedReason(row: TransactionRow): string | null {
  if (countsInTotals(row)) return null;
  if (row.isTransfer) return "振替";
  if (row.excluded) return "計算対象外";
  return `${ACCOUNT_TYPE_LABELS[row.account.type]}の口座`;
}

function Row({
  row,
  open,
  onToggle,
}: {
  row: TransactionRow;
  open: boolean;
  onToggle: () => void;
}) {
  const muted = row.excluded && !row.isTransfer;
  const reason = uncountedReason(row);
  // A closed row keeps to one line a line; the open row wraps, so a long
  // name reads in full where it was tapped.
  const clip = open ? "wrap-anywhere" : "truncate";
  return (
    <li className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={`grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-5 py-2.5 text-left hover:bg-bg ${
          open ? "bg-bg" : ""
        }`}
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className={`text-sm ${clip} ${muted ? "text-muted" : ""}`}>
              {row.description || "（内容なし）"}
            </span>
            {row.isTransfer && (
              <Marker>
                <ArrowLeftRight size={11} strokeWidth={2} aria-hidden />
                振替
              </Marker>
            )}
            {row.excluded && <Marker>計算対象外</Marker>}
          </span>
          <span className={`text-xs text-muted ${clip}`}>
            {categoryOf(row)}
            <span aria-hidden> · </span>
            {row.account.name}
            {row.counterpart !== null && ` → ${row.counterpart.name}`}
          </span>
        </span>
        <Amount
          value={row.amount}
          sign="always"
          tone={amountTone(row)}
          className="text-[15px] font-semibold"
        />
      </button>
      {open && (
        <div className="flex flex-col gap-2 bg-bg px-5 pb-3 text-xs">
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
            <Detail label="日付">{formatDate(row.date)}</Detail>
            <Detail label="内容">{row.description || "（内容なし）"}</Detail>
            <Detail label="項目">{categoryOf(row)}</Detail>
            <Detail label="口座">
              {row.account.name}（{ACCOUNT_TYPE_LABELS[row.account.type]}）
            </Detail>
            {row.counterpart !== null && <Detail label="振替先">{row.counterpart.name}</Detail>}
            <Detail label="集計">{reason === null ? "収支に含む" : `含まない（${reason}）`}</Detail>
          </dl>
          <a
            href={moneyforwardMonthUrl(monthOf(row.date))}
            target="_blank"
            rel="noreferrer"
            className="flex h-8 items-center gap-1 self-start text-[13px] text-accent hover:underline"
          >
            MoneyForward で開く
            <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
          </a>
        </div>
      )}
    </li>
  );
}

function Marker({ children }: { children: ReactNode }) {
  return (
    <span className="flex shrink-0 items-center gap-0.5 rounded border border-border px-1 text-[11px] leading-4 text-muted">
      {children}
    </span>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="m-0 break-words">{children}</dd>
    </>
  );
}
