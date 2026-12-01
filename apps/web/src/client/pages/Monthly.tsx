import type { MonthlySummary } from "@asset-dashboard/db/types";
import { ChevronLeft, ChevronRight, Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { useApi, type ApiState } from "../api.ts";
import { currentMonth, formatMonth, shiftMonth } from "../dates.ts";
import { formatPercent, savingsRate, toneClass, toneOf } from "../money.ts";
import { useReportMonth } from "../report-month.ts";
import { Amount, Card, CardTitle, InfoButton, LoadError, Notice, Skeleton } from "../ui.tsx";

export function Monthly() {
  const [month, setMonth] = useReportMonth();
  const previous = shiftMonth(month, -1);
  const summary = useApi<MonthlySummary>(`/api/summary?month=${month}`);
  const before = useApi<MonthlySummary>(`/api/summary?month=${previous}`);
  const prior = before.status === "ready" ? before.data : null;
  const isLatest = month >= currentMonth();

  return (
    <>
      <div className="flex items-center gap-2">
        <MonthButton
          label="前の月"
          disabled={previous === month}
          onClick={() => setMonth(previous)}
        >
          <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
        </MonthButton>
        <h1 className="m-0 px-2 text-[22px] font-bold">{formatMonth(month, true)}</h1>
        <MonthButton
          label="次の月"
          disabled={isLatest}
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
        </MonthButton>
      </div>
      <MonthBody summary={summary} prior={prior} />
    </>
  );
}

function MonthButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-11 cursor-pointer place-items-center rounded-[10px] border border-border bg-surface text-ink disabled:cursor-default disabled:text-border"
    >
      {children}
    </button>
  );
}

function MonthBody({
  summary,
  prior,
}: {
  summary: ApiState<MonthlySummary>;
  prior: MonthlySummary | null;
}) {
  if (summary.status === "loading") {
    return (
      <>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
          <Skeleton className="h-[110px] rounded-[14px]" />
          <Skeleton className="h-[110px] rounded-[14px]" />
          <Skeleton className="h-[110px] rounded-[14px]" />
        </div>
        <Skeleton className="h-64 rounded-[14px]" />
      </>
    );
  }
  if (summary.status === "error") {
    return (
      <Card>
        <LoadError retry={summary.retry} />
      </Card>
    );
  }
  const { income, expense, net } = summary.data;
  const expenseChange = prior === null ? null : expense - prior.expense;
  const rate = savingsRate(income, net);
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3 md:gap-4">
        <Stat label="収入" value={<Amount value={income} />}>
          {prior !== null && (
            <span className="text-muted">
              前月 <Amount value={prior.income} />
            </span>
          )}
        </Stat>
        <Stat label="支出" value={<Amount value={expense} />}>
          {expenseChange !== null && (
            <span className="text-muted">
              前月より{" "}
              <Amount
                value={expenseChange}
                sign="always"
                tone={toneOf(expenseChange, "direction")}
              />
            </span>
          )}
        </Stat>
        <Stat
          label="収支"
          value={<Amount value={net} sign="always" tone={toneOf(net, "outcome")} />}
        >
          {rate !== null && (
            <span className="text-muted">
              貯蓄率{" "}
              <span className={toneClass[toneOf(rate, "outcome")]}>
                {formatPercent(rate, "negative", 0)}
              </span>
            </span>
          )}
        </Stat>
      </div>
      <Categories summary={summary.data} prior={prior} />
    </>
  );
}

function Stat({
  label,
  value,
  children,
}: {
  label: string;
  value: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-[14px] border border-border bg-surface p-5">
      <span className="text-xs text-muted">{label}</span>
      <span className="text-[26px] font-semibold">{value}</span>
      <span className="num min-h-[18px] text-xs">{children}</span>
    </div>
  );
}

function spent(rows: MonthlySummary["byCategory"]) {
  return rows
    .filter((row) => row.amount < 0)
    .map((row) => ({ name: row.categoryMajor, amount: -row.amount }));
}

// Expense categories, largest first, each against the previous month.
function Categories({ summary, prior }: { summary: MonthlySummary; prior: MonthlySummary | null }) {
  const rows = spent(summary.byCategory).toSorted((a, b) => b.amount - a.amount);
  const before = new Map(
    prior === null ? [] : spent(prior.byCategory).map((row) => [row.name, row.amount]),
  );
  const largest = rows[0]?.amount ?? 0;

  return (
    <Card label="カテゴリ別支出" className="gap-4">
      <div className="flex items-center justify-between">
        <CardTitle>カテゴリ別支出</CardTitle>
        <InfoButton label="集計の対象">口座間の振替は含みません</InfoButton>
      </div>
      {rows.length === 0 ? (
        <Notice icon={Inbox}>この月の支出はありません</Notice>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0 text-[13px]">
          {rows.map((row) => {
            const change = prior === null ? null : row.amount - (before.get(row.name) ?? 0);
            return (
              <li
                key={row.name}
                className="grid grid-cols-[minmax(0,1fr)_auto_minmax(76px,auto)] items-center gap-x-3 gap-y-1.5 md:grid-cols-[120px_minmax(0,1fr)_minmax(96px,auto)_minmax(80px,auto)]"
              >
                <span className="col-start-1 row-start-1 truncate">{row.name}</span>
                <span
                  aria-hidden
                  className="col-span-3 row-start-2 block h-2 rounded bg-track md:col-span-1 md:col-start-2 md:row-start-1"
                >
                  <span
                    className="block h-2 rounded bg-accent"
                    style={{ width: `${(row.amount / largest) * 100}%` }}
                  />
                </span>
                <Amount
                  value={row.amount}
                  className="col-start-2 row-start-1 text-right md:col-start-3"
                />
                <span className="col-start-3 row-start-1 text-right text-xs md:col-start-4">
                  {change !== null && (
                    <Amount value={change} sign="always" tone={toneOf(change, "direction")} />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
