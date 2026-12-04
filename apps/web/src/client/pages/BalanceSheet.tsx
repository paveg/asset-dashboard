import type {
  BalanceSheet as Sheet,
  IsoDate,
  NetWorthHistoryPoint,
} from "@asset-dashboard/db/types";
import { CalendarDays, Inbox } from "lucide-react";
import { useApi } from "../api.ts";
import { positiveSlices } from "../allocation.ts";
import { AllocationBar } from "../charts/AllocationBar.tsx";
import { AssetHistoryChart } from "../charts/AssetHistoryChart.tsx";
import { BalanceChart } from "../charts/BalanceChart.tsx";
import { toColumns } from "../balance-chart.ts";
import { formatDay } from "../dates.ts";
import { formatPercent, toneOf } from "../money.ts";
import type { ReactNode } from "react";
import {
  Amount,
  Card,
  CardTitle,
  LoadError,
  Notice,
  Skeleton,
  SubTitle,
  TextSkeleton,
  Tip,
  useSettledHeight,
} from "../ui.tsx";

export function BalanceSheet() {
  const sheet = useApi<Sheet>("/api/balance-sheet");
  const chart = useSettledHeight("balance-chart", sheet.status === "ready");
  switch (sheet.status) {
    case "loading": {
      const figure = (sample: string) => (
        <TextSkeleton sample={sample} className={`num ${figureText}`} />
      );
      return (
        <>
          <TotalsFrame
            netWorth={<TextSkeleton sample="¥0,000,000" className={`num ${netWorthText}`} />}
            assets={figure("¥0,000,000")}
            liabilities={figure("¥000,000")}
          />
          <Skeleton className="min-h-[497px] rounded-2xl md:min-h-[505px]" style={chart.style} />
          <HistoryCard />
          <div className="grid gap-4 md:grid-cols-2 md:gap-5">
            <Skeleton className="h-64 rounded-2xl" />
            <Skeleton className="h-64 rounded-2xl" />
          </div>
        </>
      );
    }
    case "error":
      return (
        <Card>
          <LoadError retry={sheet.retry} />
        </Card>
      );
    case "ready":
      if (sheet.data.assets.date === null && sheet.data.liabilities.date === null) {
        return (
          <Card label="バランスシート">
            <Notice icon={Inbox}>まだ記録がありません</Notice>
          </Card>
        );
      }
      return (
        <>
          <Totals sheet={sheet.data} />
          <ChartCard sheet={sheet.data} cardRef={chart.ref} />
          <HistoryCard />
          <div className="grid items-start gap-4 md:grid-cols-2 md:gap-5">
            <AssetsCard assets={sheet.data.assets} />
            <LiabilitiesCard liabilities={sheet.data.liabilities} />
          </div>
        </>
      );
  }
}

const netWorthText = "text-[34px] font-semibold md:text-[44px]";
const figureText = "text-xl font-semibold md:text-2xl";

function Totals({ sheet }: { sheet: Sheet }) {
  return (
    <TotalsFrame
      netWorth={
        <Amount
          value={sheet.netWorth}
          tone={toneOf(sheet.netWorth, "outcome")}
          className={netWorthText}
        />
      }
      assets={<Amount value={sheet.assets.total} className={figureText} />}
      liabilities={<Amount value={sheet.liabilities.total} className={figureText} />}
    />
  );
}

// The totals, laid out the same while loading and once they arrive.
function TotalsFrame({
  netWorth,
  assets,
  liabilities,
}: {
  netWorth: ReactNode;
  assets: ReactNode;
  liabilities: ReactNode;
}) {
  return (
    <section
      aria-label="純資産"
      className="grid grid-cols-2 gap-x-6 gap-y-4 md:flex md:flex-wrap md:items-end md:gap-10"
    >
      <div className="col-span-2 flex flex-col gap-1.5">
        <Tip content="資産 − 負債" className="self-start text-[13px] text-muted">
          純資産
        </Tip>
        {netWorth}
      </div>
      <Figure label="資産">{assets}</Figure>
      <Figure label="負債">{liabilities}</Figure>
    </section>
  );
}

function ChartCard({
  sheet,
  cardRef,
}: {
  sheet: Sheet;
  cardRef: (element: HTMLElement | null) => void;
}) {
  const columns = toColumns(sheet);
  if (columns === null) return null;
  return (
    <Card label="バランスシートの図" ref={cardRef}>
      <BalanceChart columns={columns} />
    </Card>
  );
}

function HistoryCard() {
  const history = useApi<NetWorthHistoryPoint[]>("/api/net-worth-history");
  const settled = useSettledHeight("asset-history", history.status === "ready");
  switch (history.status) {
    case "loading":
      return (
        <Skeleton className="min-h-[558px] rounded-2xl md:min-h-[547px]" style={settled.style} />
      );
    case "error":
      return (
        <Card label="資産推移" className="gap-3">
          <CardTitle>資産推移</CardTitle>
          <LoadError retry={history.retry} />
        </Card>
      );
    case "ready":
      return (
        <Card label="資産推移" ref={settled.ref}>
          {history.data.length < 2 ? (
            <div className="flex flex-col gap-3">
              <CardTitle>資産推移</CardTitle>
              <Notice icon={Inbox}>まだ推移がありません</Notice>
            </div>
          ) : (
            <AssetHistoryChart points={history.data} />
          )}
        </Card>
      );
  }
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] text-muted">{label}</span>
      {children}
    </div>
  );
}

function SideHeading({ title, date, source }: { title: string; date: IsoDate; source: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <CardTitle>{title}</CardTitle>
      <Tip
        content={`${source}の ${formatDay(date)} 時点`}
        className="num flex items-center gap-1.5 text-xs text-muted"
      >
        <CalendarDays size={14} strokeWidth={1.75} aria-hidden />
        {formatDay(date)}
      </Tip>
    </div>
  );
}

function AssetsCard({ assets }: { assets: Sheet["assets"] }) {
  const slices = positiveSlices(assets.byCategory);
  if (assets.date === null || slices.length === 0) {
    return (
      <Card label="資産" className="gap-3">
        <CardTitle>資産</CardTitle>
        <Notice icon={Inbox}>資産のデータはまだありません</Notice>
      </Card>
    );
  }
  const total = slices.reduce((sum, slice) => sum + slice.amount, 0);
  return (
    <Card label="資産" className="gap-4">
      <SideHeading title="資産" date={assets.date} source="資産推移" />
      <AllocationBar slices={slices} total={total} />
      <ul className="m-0 flex list-none flex-col p-0 text-[13px]">
        {assets.byCategory.map((row) => (
          <li
            key={row.category}
            className="flex items-center gap-2.5 border-b border-border py-3 last:border-b-0"
          >
            <span className="min-w-0 grow wrap-anywhere">{row.category}</span>
            <Amount value={row.amount} tone={row.amount === 0 ? "muted" : undefined} />
            <span className="num w-10 text-right text-muted">
              {formatPercent(Math.max(row.amount, 0) / total, "negative", 0)}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function LiabilitiesCard({ liabilities }: { liabilities: Sheet["liabilities"] }) {
  if (liabilities.date === null) {
    return (
      <Card label="負債" className="gap-3">
        <CardTitle>負債</CardTitle>
        <Notice icon={Inbox}>負債のデータはまだありません</Notice>
      </Card>
    );
  }
  return (
    <Card label="負債" className="gap-4">
      <SideHeading title="負債" date={liabilities.date} source="負債の一覧" />
      {liabilities.byCategory.map((group) => (
        <section key={group.category} aria-label={group.category} className="flex flex-col">
          <div className="flex items-baseline justify-between gap-3 pb-1">
            <SubTitle>{group.category}</SubTitle>
            <Amount value={group.total} className="text-[13px] font-bold" />
          </div>
          <ul className="m-0 flex list-none flex-col p-0 text-[13px]">
            {withKeys(group.items).map(({ key, item }) => (
              <li
                key={key}
                className="flex items-center gap-2.5 border-b border-border py-3 last:border-b-0"
              >
                <span className="min-w-0 grow">
                  <span className="block wrap-anywhere">{item.institution}</span>
                  <span className="block pt-0.5 text-[11px] wrap-anywhere text-muted">
                    {item.name}
                  </span>
                </span>
                <Amount value={item.amount} tone={item.amount === 0 ? "muted" : undefined} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Card>
  );
}

// Two liabilities can share every label, so the key counts repeats.
function withKeys<T extends { institution: string; name: string }>(items: T[]) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const label = `${item.institution} ${item.name}`;
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return { key: `${label} ${count}`, item };
  });
}
