import type { HoldingsSummary, InvestmentHistoryPoint } from "@asset-dashboard/db/types";
import { Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { useApi } from "../api.ts";
import { ValueCostChart } from "../charts/ValueCostChart.tsx";
import { formatPercent, toneClass, toneOf } from "../money.ts";
import { Amount, Card, CardTitle, InfoButton, LoadError, Notice, Skeleton } from "../ui.tsx";

export function Investments() {
  const holdings = useApi<HoldingsSummary | null>("/api/holdings");
  switch (holdings.status) {
    case "loading":
      return (
        <>
          <Skeleton className="h-20 w-full max-w-xl" />
          <Skeleton className="h-64 rounded-[14px]" />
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

function Totals({ summary: { total } }: { summary: HoldingsSummary }) {
  const gainTone = toneOf(total.gain, "outcome");
  return (
    <section
      aria-label="合計"
      className="grid grid-cols-2 gap-x-6 gap-y-4 md:flex md:flex-wrap md:items-end md:gap-10"
    >
      <Figure label="評価額" className="col-span-2">
        <Amount value={total.value} className="text-[34px] font-semibold md:text-[44px]" />
      </Figure>
      <Figure label="評価損益" className="col-span-2">
        <span className={`num text-xl font-semibold md:text-2xl ${toneClass[gainTone]}`}>
          <Amount value={total.gain} sign="always" />
          {total.gainRate !== null && `（${formatPercent(total.gainRate, "always")}）`}
        </span>
      </Figure>
      {total.dailyChange !== null && (
        <Figure label="前日比">
          <Amount
            value={total.dailyChange}
            sign="always"
            tone={toneOf(total.dailyChange, "outcome")}
            className="text-xl font-semibold md:text-2xl"
          />
        </Figure>
      )}
      <Figure label="取得額">
        <Amount value={total.cost} className="text-xl font-semibold md:text-2xl" />
      </Figure>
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
      {history.status === "loading" && <Skeleton className="h-40 md:h-[200px]" />}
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

const th = "py-2.5 text-xs font-normal text-muted border-b border-border";
const td = "py-3.5 border-b border-border";

function HoldingsCard({ summary }: { summary: HoldingsSummary }) {
  return (
    <Card label="保有銘柄" className="gap-3">
      <CardTitle>保有銘柄</CardTitle>
      <div className="-mx-5 overflow-x-auto px-5 md:mx-0 md:px-0">
        <table className="num w-full min-w-[680px] border-collapse text-right text-[13px]">
          <thead>
            <tr>
              <th scope="col" className={`${th} text-left`}>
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
                <th scope="row" className={`${td} text-left font-sans font-normal`}>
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
