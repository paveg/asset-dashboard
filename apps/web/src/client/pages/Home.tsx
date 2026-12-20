import { Tabs } from "@base-ui/react/tabs";
import type { CashEvent } from "@asset-dashboard/db/domain/cash-flow";
import type {
  BalanceSheet,
  LatestAssets,
  MonthlySummary,
  NetWorthHistoryPoint,
} from "@asset-dashboard/db/types";
import { useLocalStorage } from "@mantine/hooks";
import { ArrowLeftRight, ChevronRight, CircleAlert, Inbox } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useApi, type ApiState } from "../api.ts";
import { excludedLabel } from "../card-settings.ts";
import { cashDays } from "../cash-chart.ts";
import {
  eventHref,
  eventKeys,
  eventTag,
  floorSentence,
  reserveSummary,
  isWithdrawal,
  lowDay,
  parseStoredScope,
  scopeFromKey,
  scopeKey,
  shortfalls,
  TOTAL_SCOPE,
  viewOf,
  type BankLabels,
  type CashForecast,
  type CashScope,
  type ScopeView,
} from "../cash-scope.ts";
import { toSlices } from "../allocation.ts";
import { AllocationBar } from "../charts/AllocationBar.tsx";
import { CashChart, cashReadoutHeight } from "../charts/CashChart.tsx";
import { Sparkline } from "../charts/Sparkline.tsx";
import { currentMonth, formatAxisMonth, formatDay, formatMonth, shiftMonth } from "../dates.ts";
import { balanceTone, formatPercent, formatYen, savingsRate, toneClass, toneOf } from "../money.ts";
import { monthlyHref } from "../report-month.ts";
import {
  Amount,
  Card,
  CardTitle,
  Disclosure,
  Hint,
  InfoButton,
  Link,
  LoadError,
  Notice,
  Skeleton,
  SubTitle,
  TextSkeleton,
  Tip,
  useSettledHeight,
} from "../ui.tsx";

export function Home() {
  return (
    <>
      <CashCard />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4 md:gap-5">
        <NetWorthCard />
        <MonthCard />
        <AllocationCard />
      </div>
    </>
  );
}

// The card's parts sit in one grid. Below lg they read top to bottom: the
// verdict, the balances, the chart, then the schedule folded away. From lg
// the schedule takes the right column beside the other three.
const cashGrid = "grid gap-x-10 gap-y-5 lg:grid-cols-[3fr_2fr] lg:grid-rows-[auto_auto_1fr]";
const verdictCell = "lg:col-start-1 lg:row-start-1";
const depositsCell = "lg:col-start-1 lg:row-start-3";
const chartCell = "lg:col-start-1 lg:row-start-2";
const eventsCell = "lg:col-start-2 lg:row-span-3 lg:row-start-1";

function CashCard() {
  const forecast = useApi<CashForecast>("/api/cash-forecast");
  // Every visit opens 予定 folded, so only the folded card's height is kept.
  const [eventsOpen, setEventsOpen] = useState(false);
  const settled = useSettledHeight("cash", forecast.status === "ready", !eventsOpen);
  const [stored, setStored] = useLocalStorage<CashScope>({
    key: "asset-dashboard:cash-scope",
    defaultValue: TOTAL_SCOPE,
    getInitialValueInEffect: false,
    serialize: (scope) => JSON.stringify(scope),
    deserialize: parseStoredScope,
  });

  switch (forecast.status) {
    case "loading":
      return <CashSkeleton style={settled.style} />;
    case "error":
      return (
        <Card label="現金" className="gap-3">
          <CardTitle>現金</CardTitle>
          <LoadError retry={forecast.retry} />
        </Card>
      );
    case "ready":
      if (forecast.data.banks.length === 0) {
        return (
          <Card label="現金" className="gap-3">
            <CardTitle>現金</CardTitle>
            <Notice icon={Inbox}>銀行口座のデータはまだありません</Notice>
          </Card>
        );
      }
      return (
        <CashView
          forecast={forecast.data}
          stored={stored}
          onScope={setStored}
          eventsOpen={eventsOpen}
          onEventsOpen={setEventsOpen}
          cardRef={settled.ref}
        />
      );
  }
}

// The ready card's frame, each part at its own height.
function CashSkeleton({ style }: { style: ReturnType<typeof useSettledHeight>["style"] }) {
  return (
    <Card label="現金" className="gap-4" style={style}>
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <CardTitle>現金</CardTitle>
        <Skeleton className="h-10 w-44 rounded-[10px] md:h-[38px]" />
      </div>
      <div className={cashGrid}>
        <div className={`flex flex-col gap-0.5 ${verdictCell}`}>
          <div className="flex h-8 items-center text-xs text-muted">最低残高</div>
          <TextSkeleton
            sample="¥0,000,000"
            className="num text-[34px] leading-[1.1] font-semibold md:text-4xl"
          />
        </div>
        <div className={`min-w-0 ${depositsCell}`}>
          <DepositsSkeleton />
          <div aria-hidden className="mt-2 h-10 animate-pulse rounded-md bg-track" />
        </div>
        <div className={`flex flex-col gap-1.5 ${chartCell}`}>
          <div className={`flex flex-col justify-end ${cashReadoutHeight}`}>
            <TextSkeleton sample="00/00（月）" className="num text-[11px]" />
            <TextSkeleton sample="¥0,000,000" className="num text-[15px] leading-5 font-semibold" />
          </div>
          <Skeleton className="h-[140px] md:h-[180px]" />
          <div className="h-4" />
        </div>
        <div className={`flex flex-col ${eventsCell}`}>
          <div className="flex h-11 items-center lg:h-auto lg:pb-1">
            <SubTitle>予定</SubTitle>
          </div>
          <Skeleton className="hidden h-[740px] lg:block" />
        </div>
      </div>
    </Card>
  );
}

function CashView({
  forecast,
  stored,
  onScope,
  eventsOpen,
  onEventsOpen,
  cardRef,
}: {
  forecast: CashForecast;
  stored: CashScope;
  onScope: (scope: CashScope) => void;
  eventsOpen: boolean;
  onEventsOpen: (open: boolean) => void;
  cardRef: (element: HTMLElement | null) => void;
}) {
  const view = viewOf(forecast, stored);
  const tabs = [
    { key: scopeKey(TOTAL_SCOPE), label: "合計" },
    ...forecast.banks.map((bank) => ({
      key: scopeKey({ kind: "bank", externalId: bank.account.externalId }),
      label: view.labelOf(bank.account),
    })),
  ];
  const key = scopeKey(view.scope);

  return (
    <Tabs.Root
      value={key}
      onValueChange={(value: string) => onScope(scopeFromKey(value))}
      ref={cardRef}
      render={<section aria-label="現金" />}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 md:p-6"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <CardTitle>現金</CardTitle>
        <Tabs.List
          aria-label="口座"
          className="flex max-w-full min-w-0 gap-0.5 overflow-x-auto rounded-[10px] bg-track p-[3px]"
        >
          {tabs.map((tab) => (
            <Tabs.Tab
              key={tab.key}
              value={tab.key}
              className="h-[34px] shrink-0 cursor-pointer rounded-lg px-2.5 text-[13px] whitespace-nowrap text-muted data-[active]:bg-surface data-[active]:font-bold data-[active]:text-ink md:h-8 md:px-3"
            >
              {tab.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </div>
      <Tabs.Panel value={key} className={cashGrid}>
        <div className={`flex min-w-0 flex-col gap-3 ${verdictCell}`}>
          <MinBalance view={view} />
          <Shortfalls lines={shortfalls(forecast, view)} />
          <Suggestions view={view} />
        </div>
        <div className={`min-w-0 ${depositsCell}`}>
          <Deposits forecast={forecast} labelOf={view.labelOf} />
        </div>
        <div className={`min-w-0 ${chartCell}`}>
          <CashChart
            key={key}
            days={cashDays(view.projection, forecast.to)}
            floor={view.projection.floor}
            label={forecastLabel(view, forecast.to)}
          />
        </div>
        <div className={`min-w-0 ${eventsCell}`}>
          <Events view={view} open={eventsOpen} onOpenChange={onEventsOpen} />
        </div>
      </Tabs.Panel>
    </Tabs.Root>
  );
}

function forecastLabel(view: ScopeView, to: CashForecast["to"]): string {
  const { label, projection } = view;
  const range = `${formatDay(projection.effectiveFrom)}から${formatDay(to)}`;
  const low = `最低 ${formatYen(projection.minBalance)}（${lowDay(projection)}）`;
  const floor = projection.floor === 0 ? "" : `。${floorSentence(projection)}`;
  return `${label}の残高予測、${range}。${low}${floor}`;
}

function MinBalance({ view: { projection } }: { view: ScopeView }) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex h-8 items-center gap-1 text-xs text-muted">
        最低残高
        <span className="num">{lowDay(projection)}</span>
        <InfoButton label="最低残高について">{floorSentence(projection)}</InfoButton>
      </div>
      <Amount
        value={projection.minBalance}
        tone={balanceTone(projection.minBalance, projection.floor)}
        className="text-[34px] leading-[1.1] font-semibold md:text-4xl"
      />
    </div>
  );
}

// The fall below a floor, said in words beside the number rather than only
// in its color.
function Shortfalls({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px] text-loss">
      {lines.map((line) => (
        <li key={line} className="flex items-start gap-1.5 text-pretty">
          <CircleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-px shrink-0" />
          {line}
        </li>
      ))}
    </ul>
  );
}

function Suggestions({ view }: { view: ScopeView }) {
  const { labelOf } = view;
  if (view.suggestions.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {view.suggestions.flatMap((suggestion) => [
        ...suggestion.transfers.map((transfer) => (
          <Hint
            key={`${suggestion.destination.externalId}-${transfer.source.externalId}`}
            content={`${formatDay(suggestion.deadline)}までに${labelOf(suggestion.destination)}へ移すと、安全ラインを保てます`}
          >
            <button
              type="button"
              className="flex h-11 cursor-pointer items-center gap-2 rounded-[10px] border border-border bg-bg px-3.5 text-[13px] hover:border-muted md:h-10"
            >
              <ArrowLeftRight size={16} strokeWidth={1.75} aria-hidden />
              {view.scope.kind === "total" && `${labelOf(suggestion.destination)}へ `}
              {labelOf(transfer.source)}から
              <Amount value={transfer.amount} className="font-semibold" />
            </button>
          </Hint>
        )),
        suggestion.uncovered > 0 && (
          <span
            key={`${suggestion.destination.externalId}-uncovered`}
            className="text-[13px] text-loss"
          >
            {labelOf(suggestion.destination)}は <Amount value={suggestion.uncovered} /> 足りません
          </span>
        ),
      ])}
    </div>
  );
}

// Each event on two lines: what it is across the full width, then its
// amount and the balance after it in columns shared by every row.
function Events({
  view: { projection },
  open,
  onOpenChange,
}: {
  view: ScopeView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const count = projection.events.length;
  return (
    <Disclosure
      title="予定"
      summary={count === 0 ? "なし" : `${count}件`}
      open={open}
      onOpenChange={onOpenChange}
    >
      {count === 0 ? (
        <Notice icon={Inbox}>この期間の予定はありません</Notice>
      ) : (
        <ul className="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 p-0 text-[13px]">
          <li
            aria-hidden
            className="col-span-3 grid grid-cols-subgrid border-b border-border py-1.5 text-[11px] text-muted"
          >
            <span className="col-start-2 text-right">金額</span>
            <span className="text-right">残高</span>
          </li>
          {eventKeys(projection.events).map(([key, event]) => (
            <EventRow key={key} event={event} floor={projection.floor} />
          ))}
        </ul>
      )}
    </Disclosure>
  );
}

function EventRow({ event, floor }: { event: CashEvent; floor: number }) {
  const tone = balanceTone(event.balanceAfter, floor);
  const tag = eventTag(event);
  const href = eventHref(event);
  return (
    // The link's hit area stretches over the whole row, and the tag sits
    // above it.
    <li className="relative col-span-3 grid grid-cols-subgrid gap-y-0.5 border-b border-border py-2.5 last:border-b-0">
      <span className="num whitespace-nowrap text-muted">{formatDay(event.date)}</span>
      <span className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        {href === null ? (
          <span className="wrap-anywhere">{event.description}</span>
        ) : (
          <Link
            href={href}
            label={`${event.description}の明細`}
            className="wrap-anywhere underline decoration-border underline-offset-4 after:absolute after:inset-0 hover:decoration-ink"
          >
            {event.description}
          </Link>
        )}
        {tag && (
          <Hint content={tag.tip}>
            <button
              type="button"
              className="relative shrink-0 cursor-pointer rounded border border-border px-1.5 text-[11px] text-muted hover:text-ink"
            >
              {tag.label}
            </button>
          </Hint>
        )}
      </span>
      <span className="col-start-2 text-right">
        <span className="sr-only">金額 </span>
        <Amount value={event.amount} sign="always" tone={toneOf(event.amount, "direction")} />
      </span>
      <span className="text-right">
        <span className="sr-only">残高 </span>
        <Amount
          value={event.balanceAfter}
          tone={tone}
          className={tone === "loss" ? "font-bold" : ""}
        />
      </span>
    </li>
  );
}

// Amount columns size to their amounts. The label column takes the rest and
// wraps: max-w-0 lets it shrink below its content.
const th = "py-1.5 text-[11px] font-normal text-muted";
const td = "py-2.5";
const fill = "w-full max-w-0";

function Deposits({ forecast, labelOf }: { forecast: CashForecast; labelOf: BankLabels }) {
  const withdrawals = forecast.total.events
    .filter(isWithdrawal)
    .reduce((sum, event) => sum - event.amount, 0);
  return (
    <div className="flex flex-col">
      <DepositsFrame
        footer={
          <>
            <span>{formatDay(forecast.to)}までの引き落とし</span>
            <Amount value={withdrawals} className="text-sm text-ink" />
          </>
        }
      >
        {forecast.banks.map((bank) => (
          <DepositRow
            key={bank.account.externalId}
            label={labelOf(bank.account)}
            balance={bank.startBalance}
            min={bank.minBalance}
            floor={bank.floor}
            className="border-b border-border"
          />
        ))}
        <DepositRow
          label="全口座合計"
          balance={forecast.total.startBalance}
          min={forecast.total.minBalance}
          floor={forecast.total.floor}
          className="font-semibold"
        />
      </DepositsFrame>
      <p
        className={`pt-2 text-sm whitespace-pre-line ${forecast.total.minBalance < forecast.total.floor ? "text-loss" : "text-muted"}`}
      >
        {reserveSummary(forecast.total)}
      </p>
      {forecast.unmappedCards.length > 0 && (
        <Link
          href="/settings"
          className="flex items-center gap-0.5 pt-2 text-xs text-loss underline-offset-2 hover:underline"
        >
          {forecast.unmappedCards.map((card) => card.card.name).join("、")}
          の引き落とし口座が未設定です
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
        </Link>
      )}
      {forecast.excludedCards.length > 0 && (
        <Link
          href="/settings"
          className="flex items-center gap-0.5 pt-2 text-xs text-muted underline-offset-2 hover:underline"
        >
          利用分を見込めていないカード：{forecast.excludedCards.map(excludedLabel).join("、")}
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
        </Link>
      )}
    </div>
  );
}

// The table of deposits and the withdrawals under it, laid out the same
// while loading.
function DepositsFrame({ footer, children }: { footer: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <div className="pb-1">
        <SubTitle>預金</SubTitle>
      </div>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className={`${th} ${fill} text-left`}>
              <span className="sr-only">口座</span>
            </th>
            <th scope="col" className={`${th} pl-3 text-right`}>
              残高
            </th>
            <th scope="col" className={`${th} pl-3 text-right whitespace-nowrap`}>
              最低残高
            </th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      <div className="flex items-baseline justify-between border-t border-border pt-2.5 text-xs text-muted">
        {footer}
      </div>
    </div>
  );
}

// Two banks and the total: the fewest rows a forecast with a choice of
// scope has.
function DepositsSkeleton() {
  const amount = <TextSkeleton sample="¥0,000,000" className="num ml-auto" />;
  return (
    <DepositsFrame
      footer={
        <>
          <TextSkeleton sample="0/00までの引き落とし" />
          <TextSkeleton sample="¥000,000" className="num text-sm" />
        </>
      }
    >
      {["0", "1", "total"].map((key) => (
        <tr key={key} className={key === "total" ? "" : "border-b border-border"}>
          <th scope="row" className={`${td} ${fill} text-left`}>
            <TextSkeleton sample="A銀行" />
          </th>
          <td className={`${td} pl-3`}>{amount}</td>
          <td className={`${td} pl-3`}>{amount}</td>
        </tr>
      ))}
    </DepositsFrame>
  );
}

function DepositRow({
  label,
  balance,
  min,
  floor,
  className,
}: {
  label: string;
  balance: number;
  min: number;
  floor: number;
  className: string;
}) {
  const tone = balanceTone(min, floor);
  return (
    <tr className={className}>
      <th scope="row" className={`${td} ${fill} text-left wrap-anywhere [font-weight:inherit]`}>
        {label}
      </th>
      <td className={`${td} pl-3 text-right`}>
        <Amount value={balance} />
      </td>
      <td className={`${td} pl-3 text-right`}>
        <Amount value={min} tone={tone} className={tone === "loss" ? "font-bold" : ""} />
      </td>
    </tr>
  );
}

function SmallCard({
  label,
  heading,
  children,
}: {
  label: string;
  heading?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card label={label} className="gap-3">
      {heading ?? <CardTitle>{label}</CardTitle>}
      {children}
    </Card>
  );
}

// The heading of a small card with a link to the screen that holds its
// detail.
function LinkedHeading({
  title,
  href,
  label,
}: {
  title: string;
  href: Parameters<typeof Link>[0]["href"];
  label: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <CardTitle>{title}</CardTitle>
      <Link
        href={href}
        label={label}
        className="flex h-11 items-center gap-0.5 rounded-lg pr-1.5 pl-3 text-[13px] text-accent md:h-9"
      >
        <span className="hidden md:inline">詳細</span>
        <ChevronRight size={18} strokeWidth={1.75} aria-hidden />
      </Link>
    </div>
  );
}

const netWorthText = "text-[28px] font-semibold md:text-[30px]";

// 純資産 is the balance sheet's: assets less liabilities, from the same
// route. The history under it holds assets only, since liabilities are kept
// from their first scrape on, so it says so.
function NetWorthCard() {
  const sheet = useApi<BalanceSheet>("/api/balance-sheet");
  const heading = (
    <LinkedHeading title="純資産" href="/balance-sheet" label="バランスシートを開く" />
  );
  return (
    <SmallCard label="純資産" heading={heading}>
      <NetWorthFigure sheet={sheet} />
      <AssetTrend />
    </SmallCard>
  );
}

function NetWorthFigure({ sheet }: { sheet: ApiState<BalanceSheet> }) {
  if (sheet.status === "loading") {
    return (
      <div className="flex flex-col gap-0.5">
        <TextSkeleton sample="¥0,000,000" className={`num ${netWorthText}`} />
        <TextSkeleton sample="資産 ¥0,000,000 − 負債 ¥000,000" className="text-xs" />
      </div>
    );
  }
  if (sheet.status === "error") return <LoadError retry={sheet.retry} />;
  const { assets, liabilities, netWorth } = sheet.data;
  if (assets.date === null && liabilities.date === null) {
    return <Notice icon={Inbox}>まだ記録がありません</Notice>;
  }
  return (
    <div className="flex flex-col gap-0.5">
      <Amount value={netWorth} tone={toneOf(netWorth, "outcome")} className={netWorthText} />
      <span className="text-xs text-muted">
        資産 <Amount value={assets.total} /> − 負債 <Amount value={liabilities.total} />
      </span>
    </div>
  );
}

const trendChart = "h-16 md:h-[90px]";

function AssetTrend() {
  const history = useApi<NetWorthHistoryPoint[]>("/api/net-worth-history");
  const points = history.status === "ready" ? history.data : null;
  const latest = points?.at(-1);
  const first = points?.[0];
  if (history.status === "error") return <LoadError retry={history.retry} />;
  if (points !== null && (points.length < 2 || !latest || !first)) return null;
  const previous = points?.at(-2);
  const change = latest && previous ? latest.total - previous.total : null;
  return (
    <div className="flex flex-col gap-1.5 border-t border-border pt-3">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-muted">資産合計の推移</span>
        {change === null ? (
          history.status === "loading" && (
            <TextSkeleton sample="+¥000,000" className="num text-xs" />
          )
        ) : (
          <Tip content="資産合計の先月末との差">
            <Amount value={change} sign="always" tone={toneOf(change, "direction")} />
          </Tip>
        )}
      </div>
      {points === null || !latest || !first ? (
        <>
          <Skeleton className={trendChart} />
          <div className="h-4" />
        </>
      ) : (
        <>
          <Sparkline
            values={points.map((point) => point.total)}
            label={`資産合計は${formatMonth(first.month, true)}の${formatYen(first.total)}から${formatMonth(latest.month, true)}の${formatYen(latest.total)}`}
            className={trendChart}
          />
          <div aria-hidden className="num flex h-4 justify-between text-[11px] text-muted">
            <span>{formatAxisMonth(first.month)}</span>
            <span>{formatAxisMonth(latest.month)}</span>
          </div>
        </>
      )}
    </div>
  );
}

function MonthCard() {
  const month = shiftMonth(currentMonth(), -1);
  const summary = useApi<MonthlySummary>(`/api/summary?month=${month}`);
  return (
    <SmallCard
      label={`${formatMonth(month)}の収支`}
      heading={
        <LinkedHeading
          title={formatMonth(month)}
          href={monthlyHref(month)}
          label={`${formatMonth(month)}の収支の詳細`}
        />
      }
    >
      <MonthBody summary={summary} />
    </SmallCard>
  );
}

function MonthBody({ summary }: { summary: ApiState<MonthlySummary> }) {
  if (summary.status === "error") return <LoadError retry={summary.retry} />;
  const data = summary.status === "ready" ? summary.data : null;
  if (data !== null && data.income === 0 && data.expense === 0) {
    return <Notice icon={Inbox}>この月の取引はありません</Notice>;
  }
  const rate = data === null ? null : savingsRate(data.income, data.net);
  const blank = <TextSkeleton sample="¥000,000" className="num" />;
  return (
    <>
      <dl className="m-0 flex flex-col text-sm">
        <MonthRow label="収入" className="border-b border-border">
          {data === null ? blank : <Amount value={data.income} />}
        </MonthRow>
        <MonthRow label="支出" className="border-b border-border">
          {data === null ? blank : <Amount value={data.expense} />}
        </MonthRow>
        <MonthRow label="収支" className="font-semibold">
          {data === null ? (
            blank
          ) : (
            <Amount value={data.net} sign="always" tone={toneOf(data.net, "outcome")} />
          )}
        </MonthRow>
      </dl>
      {(data === null || rate !== null) && (
        <div className="flex items-center gap-3 text-xs">
          <span className="shrink-0 text-muted">貯蓄率</span>
          <span aria-hidden className="block h-1.5 grow rounded-[3px] bg-track">
            {rate !== null && (
              <span
                className="block h-1.5 rounded-[3px] bg-accent"
                style={{ width: `${Math.min(Math.max(rate, 0), 1) * 100}%` }}
              />
            )}
          </span>
          {rate === null ? (
            <TextSkeleton sample="00%" className="num" />
          ) : (
            <span className={`num shrink-0 ${toneClass[toneOf(rate, "outcome")]}`}>
              {formatPercent(rate, "negative", 0)}
            </span>
          )}
        </div>
      )}
    </>
  );
}

function MonthRow({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex justify-between py-2 ${className}`}>
      <dt>{label}</dt>
      <dd className="m-0">{children}</dd>
    </div>
  );
}

function AllocationCard() {
  const assets = useApi<LatestAssets | null>("/api/assets");
  if (assets.status === "loading") {
    return (
      <SmallCard label="資産配分">
        <Skeleton className="h-2.5" />
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-[13px]">
          {["0", "1", "2", "3"].map((key) => (
            <li key={key} className="flex items-center gap-2.5">
              <TextSkeleton sample="預金・現金・暗号資産" />
            </li>
          ))}
        </ul>
      </SmallCard>
    );
  }
  if (assets.status === "error") {
    return (
      <SmallCard label="資産配分">
        <LoadError retry={assets.retry} />
      </SmallCard>
    );
  }
  const positive = (assets.data?.byCategory ?? []).filter((row) => row.amount > 0);
  if (positive.length === 0) {
    return (
      <SmallCard label="資産配分">
        <Notice icon={Inbox}>まだ記録がありません</Notice>
      </SmallCard>
    );
  }
  const slices = toSlices(positive);
  const total = slices.reduce((sum, slice) => sum + slice.amount, 0);
  return (
    <SmallCard label="資産配分">
      <AllocationBar slices={slices} total={total} />
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-[13px]">
        {slices.map((slice) => (
          <li key={slice.label} className="flex items-center gap-2.5">
            <span aria-hidden className={`size-2 shrink-0 rounded-[2px] ${slice.series.swatch}`} />
            <span className="min-w-0 grow wrap-anywhere">{slice.label}</span>
            <Amount value={slice.amount} />
            <span className="num w-10 text-right text-muted">
              {formatPercent(slice.amount / total, "negative", 0)}
            </span>
          </li>
        ))}
      </ul>
    </SmallCard>
  );
}
