import type { CashflowMonth, MonthlySummary, YearMonth } from "@asset-dashboard/db/types";
import { ChevronLeft, ChevronRight, Inbox } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useApi, type ApiState } from "../api.ts";
import {
  monthsOf,
  trendSpan,
  yearToDate,
  type TrendRange,
  type TrendSpan,
} from "../cashflow-trend.ts";
import { CashflowChart } from "../charts/CashflowChart.tsx";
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
  const current = currentMonth();
  const isLatest = month >= current;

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
      <Trend month={month} current={current} onSelect={setMonth} />
      <Breakdowns summary={summary} prior={prior} />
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
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
        <Skeleton className="h-[110px] rounded-[14px]" />
        <Skeleton className="h-[110px] rounded-[14px]" />
        <Skeleton className="h-[110px] rounded-[14px]" />
      </div>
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
            <Amount value={expenseChange} sign="always" tone={toneOf(expenseChange, "direction")} />
          </span>
        )}
      </Stat>
      <Stat label="収支" value={<Amount value={net} sign="always" tone={toneOf(net, "outcome")} />}>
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

// The months around the selected one and its year to date. While the next
// answer loads, the last one stays on screen, faded, so the frame never
// jumps.
function Trend({
  month,
  current,
  onSelect,
}: {
  month: YearMonth;
  current: YearMonth;
  onSelect: (month: YearMonth) => void;
}) {
  const [range, setRange] = useState<TrendRange>("1y");
  const span = trendSpan(month, current, monthsOf(range));
  const trend = useApi<CashflowMonth[]>(`/api/cashflow?from=${span.from}&to=${span.to}`);
  const [held, setHeld] = useState<{ span: TrendSpan; points: CashflowMonth[] } | null>(null);
  if (trend.status === "ready" && held?.points !== trend.data) {
    setHeld({ span, points: trend.data });
  }

  if (trend.status === "error") {
    return (
      <Card label="月別収支推移">
        <LoadError retry={trend.retry} />
      </Card>
    );
  }
  if (held === null) {
    return (
      <>
        <Skeleton className="h-[380px] rounded-2xl" />
        <Skeleton className="h-[112px] rounded-2xl" />
      </>
    );
  }
  const fade = trend.status === "loading" ? "opacity-60" : "";
  const year = yearToDate(held.points, month);
  return (
    <>
      <Card label="月別収支推移" className={fade}>
        <CashflowChart
          points={held.points.filter((point) => point.month >= held.span.first)}
          selected={month}
          current={current}
          onSelect={onSelect}
          range={range}
          onRange={setRange}
        />
      </Card>
      {year === null ? (
        <Skeleton className="h-[112px] rounded-2xl" />
      ) : (
        <Card label="年間の累計" className={`gap-3 ${fade}`}>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <CardTitle>{year.first.slice(0, 4)}年の累計</CardTitle>
            <span className="text-xs text-muted">
              {formatMonth(year.first)}〜{formatMonth(year.last)}
              {year.last === current && "（集計中）"}
            </span>
          </div>
          <dl className="m-0 grid grid-cols-3 gap-3">
            <YearFigure label="累計収入">
              <Amount value={year.income} />
            </YearFigure>
            <YearFigure label="累計支出">
              <Amount value={year.expense} />
            </YearFigure>
            <YearFigure label="累計収支">
              <Amount value={year.net} sign="always" tone={toneOf(year.net, "outcome")} />
            </YearFigure>
          </dl>
        </Card>
      )}
    </>
  );
}

function YearFigure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="m-0 text-[15px] font-semibold md:text-lg">{children}</dd>
    </div>
  );
}

type Row = { name: string; amount: number };

function spent(summary: MonthlySummary): Row[] {
  return summary.byCategory
    .filter((row) => row.amount < 0)
    .map((row) => ({ name: row.categoryMajor, amount: -row.amount }))
    .toSorted((a, b) => b.amount - a.amount);
}

function earned(summary: MonthlySummary): Row[] {
  return summary.incomeByCategory.map((row) => ({ name: row.category, amount: row.amount }));
}

function Breakdowns({
  summary,
  prior,
}: {
  summary: ApiState<MonthlySummary>;
  prior: MonthlySummary | null;
}) {
  if (summary.status === "loading") {
    return (
      <div className="grid gap-4 md:grid-cols-2 md:gap-6">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }
  if (summary.status === "error") return null;
  return (
    <div className="grid items-start gap-4 md:grid-cols-2 md:gap-6">
      <Breakdown
        title="カテゴリ別収入"
        info="収入は中分類ごとです。返金などで入金が出金を上回った大分類も載ります。口座間の振替は含みません"
        empty="この月の収入はありません"
        bar="bg-series-2"
        rows={earned(summary.data)}
        prior={prior === null ? null : earned(prior)}
      />
      <Breakdown
        title="カテゴリ別支出"
        info="口座間の振替は含みません"
        empty="この月の支出はありません"
        bar="bg-debt-2"
        rows={spent(summary.data)}
        prior={prior === null ? null : spent(prior)}
      />
    </div>
  );
}

// Categories, largest first, each against the previous month.
function Breakdown({
  title,
  info,
  empty,
  bar,
  rows,
  prior,
}: {
  title: string;
  info: string;
  empty: string;
  bar: string;
  rows: Row[];
  prior: Row[] | null;
}) {
  const before = new Map(prior?.map((row) => [row.name, row.amount]));
  const largest = Math.max(...rows.map((row) => row.amount));

  return (
    <Card label={title} className="gap-4">
      <div className="flex items-center justify-between">
        <CardTitle>{title}</CardTitle>
        <InfoButton label="集計の対象">{info}</InfoButton>
      </div>
      {rows.length === 0 ? (
        <Notice icon={Inbox}>{empty}</Notice>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0 text-[13px]">
          {rows.map((row) => {
            const change = prior === null ? null : row.amount - (before.get(row.name) ?? 0);
            return (
              <li
                key={row.name}
                className="grid grid-cols-[minmax(0,1fr)_auto_minmax(76px,auto)] items-center gap-x-3 gap-y-1.5 lg:grid-cols-[96px_minmax(0,1fr)_minmax(88px,auto)_minmax(72px,auto)]"
              >
                <span className="col-start-1 row-start-1 truncate">{row.name}</span>
                <span
                  aria-hidden
                  className="col-span-3 row-start-2 block h-2 rounded bg-track lg:col-span-1 lg:col-start-2 lg:row-start-1"
                >
                  <span
                    className={`block h-2 rounded ${bar}`}
                    style={{ width: `${(row.amount / largest) * 100}%` }}
                  />
                </span>
                <Amount
                  value={row.amount}
                  className="col-start-2 row-start-1 text-right lg:col-start-3"
                />
                <span className="col-start-3 row-start-1 text-right text-xs lg:col-start-4">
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
