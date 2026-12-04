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
import { breakdown, categoryHref, type CategoryRow } from "../category-breakdown.ts";
import { CashflowChart } from "../charts/CashflowChart.tsx";
import { currentMonth, formatMonth, shiftMonth } from "../dates.ts";
import { formatPercent, savingsRate, toneClass, toneOf } from "../money.ts";
import { useReportMonth } from "../report-month.ts";
import {
  Amount,
  Card,
  CardTitle,
  InfoButton,
  Link,
  LoadError,
  MonthButton,
  Notice,
  Skeleton,
  TextSkeleton,
  useSettledHeight,
} from "../ui.tsx";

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
      <Breakdowns month={month} summary={summary} prior={prior} />
    </>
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
    const blank = <TextSkeleton sample="¥000,000" className="num" />;
    return (
      <div aria-busy className={statGrid}>
        <Stat label="収入" value={blank} />
        <Stat label="支出" value={blank} />
        <Stat label="収支" value={blank} lead />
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
    <div className={statGrid}>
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
      <Stat
        label="収支"
        value={<Amount value={net} sign="always" tone={toneOf(net, "outcome")} />}
        lead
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
  );
}

// A phone shows the month's 収支 first, across the width, and 収入 and
// 支出 side by side under it. From md the three sit in a row.
const statGrid = "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4";

function Stat({
  label,
  value,
  lead = false,
  children,
}: {
  label: string;
  value: ReactNode;
  lead?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={`flex min-w-0 flex-col gap-1.5 rounded-[14px] border border-border bg-surface p-4 md:p-5 ${
        lead ? "order-first col-span-2 md:order-none md:col-span-1" : ""
      }`}
    >
      <span className="text-xs text-muted">{label}</span>
      <span className="text-[22px] font-semibold md:text-[26px]">{value}</span>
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
  const settled = useSettledHeight("cashflow-trend", held !== null);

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
        <Skeleton className="min-h-[459px] rounded-2xl sm:min-h-[456px]" style={settled.style} />
        <YearCard year={null} current={current} fade="" />
      </>
    );
  }
  const fade = trend.status === "loading" ? "opacity-60" : "";
  const year = yearToDate(held.points, month);
  return (
    <>
      <Card label="月別収支推移" className={fade} ref={settled.ref}>
        <CashflowChart
          points={held.points.filter((point) => point.month >= held.span.first)}
          selected={month}
          current={current}
          onSelect={onSelect}
          range={range}
          onRange={setRange}
        />
      </Card>
      <YearCard year={year} current={current} fade={fade} />
    </>
  );
}

// The year to date, the same frame while it loads.
function YearCard({
  year,
  current,
  fade,
}: {
  year: ReturnType<typeof yearToDate>;
  current: YearMonth;
  fade: string;
}) {
  const blank = <TextSkeleton sample="¥0,000,000" className="num" />;
  return (
    <Card label="年間の累計" className={`gap-3 ${fade}`}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        {year === null ? (
          <TextSkeleton sample="0000年の累計" className="text-[15px] font-bold" />
        ) : (
          <>
            <CardTitle>{year.first.slice(0, 4)}年の累計</CardTitle>
            <span className="text-xs text-muted">
              {formatMonth(year.first)}〜{formatMonth(year.last)}
              {year.last === current && "（集計中）"}
            </span>
          </>
        )}
      </div>
      <dl className="m-0 grid grid-cols-3 gap-3">
        <YearFigure label="累計収入">
          {year === null ? blank : <Amount value={year.income} />}
        </YearFigure>
        <YearFigure label="累計支出">
          {year === null ? blank : <Amount value={year.expense} />}
        </YearFigure>
        <YearFigure label="累計収支">
          {year === null ? (
            blank
          ) : (
            <Amount value={year.net} sign="always" tone={toneOf(year.net, "outcome")} />
          )}
        </YearFigure>
      </dl>
    </Card>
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

function Breakdowns({
  month,
  summary,
  prior,
}: {
  month: YearMonth;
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
        month={month}
        title="カテゴリ別収入"
        info="収入は中分類ごとです。返金などで入金が出金を上回った大分類も載ります。口座間の振替は含みません"
        empty="この月の収入はありません"
        bar="bg-series-2"
        rows={breakdown(summary.data, "income")}
        prior={prior === null ? null : breakdown(prior, "income")}
      />
      <Breakdown
        month={month}
        title="カテゴリ別支出"
        info="出金が入金を上回った収入の中分類も載ります。口座間の振替は含みません"
        empty="この月の支出はありません"
        bar="bg-debt-2"
        rows={breakdown(summary.data, "expense")}
        prior={prior === null ? null : breakdown(prior, "expense")}
      />
    </div>
  );
}

// Categories, largest first, each against the previous month. Each opens
// its 明細 for the month.
function Breakdown({
  month,
  title,
  info,
  empty,
  bar,
  rows,
  prior,
}: {
  month: YearMonth;
  title: string;
  info: string;
  empty: string;
  bar: string;
  rows: CategoryRow[];
  prior: CategoryRow[] | null;
}) {
  const before = new Map(prior?.map((row) => [row.key, row.amount]));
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
        <ul className="-mx-2 m-0 flex list-none flex-col gap-0.5 p-0 text-[13px]">
          {rows.map((row) => {
            const change = prior === null ? null : row.amount - (before.get(row.key) ?? 0);
            return (
              <li key={row.key}>
                <Link
                  href={categoryHref(month, row)}
                  label={`${row.name}の明細`}
                  className="grid grid-cols-[minmax(0,1fr)_auto_minmax(76px,auto)] items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-1.5 hover:bg-bg lg:grid-cols-[96px_minmax(0,1fr)_minmax(88px,auto)_minmax(72px,auto)]"
                >
                  <span className="col-start-1 row-start-1 wrap-anywhere">{row.name}</span>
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
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
