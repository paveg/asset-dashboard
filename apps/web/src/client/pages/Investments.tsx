import type { HoldingsSummary, InvestmentHistoryPoint } from "@asset-dashboard/db/types";
import { Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { useApi } from "../api.ts";
import { ValueCostChart } from "../charts/ValueCostChart.tsx";
import { formatPercent, toneClass, toneOf } from "../money.ts";
import {
  Amount,
  Card,
  CardTitle,
  InfoButton,
  LoadError,
  Notice,
  Skeleton,
  TextSkeleton,
} from "../ui.tsx";

export function Investments() {
  const holdings = useApi<HoldingsSummary | null>("/api/holdings");
  switch (holdings.status) {
    case "loading":
      return (
        <>
          <TotalsFrame
            value={<TextSkeleton sample="¥000,000" className={`num ${valueText}`} />}
            gain={<TextSkeleton sample="+¥00,000（+00.0%）" className={`num ${figureText}`} />}
            daily={<TextSkeleton sample="+¥000" className={`num ${figureText}`} />}
            cost={<TextSkeleton sample="¥000,000" className={`num ${figureText}`} />}
          />
          <HistoryCard />
        </>
      );
    case "error":
      return (
        <Card>
          <LoadError retry={holdings.retry} />
        </Card>
      );
    case "ready":
      if (holdings.data === null) {
        return (
          <Card label="投資">
            <Notice icon={Inbox}>保有銘柄のデータはまだありません</Notice>
          </Card>
        );
      }
      return (
        <>
          <Totals summary={holdings.data} />
          <HistoryCard />
          <HoldingsCard summary={holdings.data} />
        </>
      );
  }
}

const valueText = "text-[34px] font-semibold md:text-[44px]";
const figureText = "text-xl font-semibold md:text-2xl";

function Totals({ summary: { total } }: { summary: HoldingsSummary }) {
  const gainTone = toneOf(total.gain, "outcome");
  return (
    <TotalsFrame
      value={<Amount value={total.value} className={valueText} />}
      gain={
        <span className={`num ${figureText} ${toneClass[gainTone]}`}>
          <Amount value={total.gain} sign="always" />
          {total.gainRate !== null && `（${formatPercent(total.gainRate, "always")}）`}
        </span>
      }
      daily={
        total.dailyChange === null ? null : (
          <Amount
            value={total.dailyChange}
            sign="always"
            tone={toneOf(total.dailyChange, "outcome")}
            className={figureText}
          />
        )
      }
      cost={<Amount value={total.cost} className={figureText} />}
    />
  );
}

// The totals, laid out the same while loading and once they arrive.
function TotalsFrame({
  value,
  gain,
  daily,
  cost,
}: {
  value: ReactNode;
  gain: ReactNode;
  daily: ReactNode;
  cost: ReactNode;
}) {
  return (
    <section
      aria-label="合計"
      className="grid grid-cols-2 gap-x-6 gap-y-4 md:flex md:flex-wrap md:items-end md:gap-10"
    >
      <Figure label="評価額" className="col-span-2">
        {value}
      </Figure>
      <Figure label="評価損益" className="col-span-2">
        {gain}
      </Figure>
      {daily !== null && <Figure label="前日比">{daily}</Figure>}
      <Figure label="取得額">{cost}</Figure>
    </section>
  );
}

function Figure({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-[13px] text-muted">{label}</span>
      {children}
    </div>
  );
}

function HistoryCard() {
  const history = useApi<InvestmentHistoryPoint[]>("/api/investment-history?months=12");
  return (
    <Card label="評価額と取得額" className="gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>評価額と取得額</CardTitle>
        <div className="flex items-center gap-4 text-xs text-muted">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-3.5 bg-accent" />
            評価額
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="w-3.5 border-t-2 border-dashed border-muted" />
            取得額
            <InfoButton label="取得額について">買い付けに使った金額の合計です</InfoButton>
          </span>
        </div>
      </div>
      {history.status === "loading" && (
        <div aria-hidden className="flex flex-col gap-1.5">
          <Skeleton className="h-40 md:h-[200px]" />
          <span className="invisible text-[11px]">0</span>
        </div>
      )}
      {history.status === "error" && <LoadError retry={history.retry} />}
      {history.status === "ready" &&
        (history.data.length === 0 ? (
          <Notice icon={Inbox}>まだ記録がありません</Notice>
        ) : (
          <ValueCostChart points={history.data} />
        ))}
    </Card>
  );
}

const th = "py-2.5 pl-4 text-xs font-normal text-muted border-b border-border";
const td = "py-3.5 pl-4 border-b border-border";

function HoldingsCard({ summary }: { summary: HoldingsSummary }) {
  return (
    <Card label="保有銘柄" className="gap-3">
      <CardTitle>保有銘柄</CardTitle>
      <HoldingList summary={summary} />
      <div className="hidden lg:block">
        <table className="num w-full border-collapse text-right text-[13px]">
          <thead>
            <tr>
              <th scope="col" className={`${th} pl-0 text-left`}>
                銘柄
              </th>
              <th scope="col" className={th}>
                評価額
              </th>
              <th scope="col" className={th}>
                取得額
              </th>
              <th scope="col" className={th}>
                評価損益
              </th>
              <th scope="col" className={th}>
                損益率
              </th>
              <th scope="col" className={`${th} w-[140px] pl-4`}>
                構成比
              </th>
            </tr>
          </thead>
          <tbody>
            {summary.holdings.map((holding) => (
              <tr key={holding.externalId}>
                <th scope="row" className={`${td} pl-0 text-left font-sans font-normal`}>
                  {holding.name}
                  <span className="block pt-0.5 text-[11px] text-muted">
                    {holding.kind}・{holding.account.institution}
                  </span>
                </th>
                <td className={td}>
                  <Amount value={holding.value} />
                </td>
                <td className={td}>
                  <Amount value={holding.cost} tone="muted" />
                </td>
                <td className={td}>
                  <Amount
                    value={holding.gain}
                    sign="always"
                    tone={toneOf(holding.gain, "outcome")}
                  />
                </td>
                <td className={`${td} ${toneClass[toneOf(holding.gain, "outcome")]}`}>
                  {holding.gainRate === null ? "—" : formatPercent(holding.gainRate, "always")}
                </td>
                <td className={`${td} pl-4 whitespace-nowrap`}>
                  <span
                    aria-hidden
                    className="mr-2 inline-block h-1.5 w-20 rounded-[3px] bg-track align-middle"
                  >
                    <span
                      className="block h-1.5 rounded-[3px] bg-accent"
                      style={{ width: `${holding.weight * 100}%` }}
                    />
                  </span>
                  <span className="inline-block w-9">
                    {formatPercent(holding.weight, "negative", 0)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// Below lg, each holding takes three lines: its name and value, where it
// is held and its gain, then its 取得額 and 構成比.
function HoldingList({ summary }: { summary: HoldingsSummary }) {
  return (
    <ul className="m-0 flex list-none flex-col p-0 text-[13px] lg:hidden">
      {summary.holdings.map((holding) => (
        <li
          key={holding.externalId}
          className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 border-b border-border py-3 last:border-b-0"
        >
          <span className="wrap-anywhere">{holding.name}</span>
          <Amount value={holding.value} className="text-right font-semibold" />
          <span className="text-[11px] wrap-anywhere text-muted">
            {holding.kind}・{holding.account.institution}
          </span>
          <span
            className={`num text-right text-xs whitespace-nowrap ${toneClass[toneOf(holding.gain, "outcome")]}`}
          >
            <Amount value={holding.gain} sign="always" />
            {holding.gainRate !== null && `（${formatPercent(holding.gainRate, "always")}）`}
          </span>
          <span className="text-[11px] text-muted">
            取得額 <Amount value={holding.cost} />
          </span>
          <span className="num text-right text-[11px] whitespace-nowrap text-muted">
            構成比 {formatPercent(holding.weight, "negative", 0)}
          </span>
        </li>
      ))}
    </ul>
  );
}
