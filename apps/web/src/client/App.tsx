import { useFetch, useLocalStorage } from "@mantine/hooks";
import type { LatestAssets, MonthlySummary, YearMonth } from "@asset-dashboard/db/types";
import { currentMonth, parseStoredMonth, shiftMonth } from "./month.ts";

const yen = new Intl.NumberFormat("ja-JP", { style: "currency", currency: "JPY" });

export function App() {
  const [month, setMonth] = useLocalStorage<YearMonth>({
    key: "asset-dashboard:month",
    defaultValue: currentMonth(),
    getInitialValueInEffect: false,
    serialize: (value) => value,
    deserialize: parseStoredMonth,
  });
  const summary = useFetch<MonthlySummary>(`/api/summary?month=${month}`);
  const assets = useFetch<LatestAssets | null>("/api/assets");

  return (
    <main>
      <header>
        <h1>asset-dashboard</h1>
        <nav aria-label="表示する月">
          <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="前の月">
            ←
          </button>
          <span className="month">{month}</span>
          <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="次の月">
            →
          </button>
        </nav>
      </header>

      <section aria-labelledby="summary-heading" aria-busy={summary.loading}>
        <h2 id="summary-heading">収支</h2>
        {summary.error && <p role="alert">収支を取得できませんでした。</p>}
        {summary.data && (
          <>
            <dl className="tiles">
              <Tile label="収入" amount={summary.data.income} />
              <Tile label="支出" amount={summary.data.expense} />
              <Tile label="収支" amount={summary.data.net} />
            </dl>
            {summary.data.byCategory.length === 0 ? (
              <p className="empty">この月の取引はありません。</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th scope="col">大項目</th>
                    <th scope="col">金額</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.data.byCategory.map((row) => (
                    <tr key={row.categoryMajor}>
                      <th scope="row">{row.categoryMajor}</th>
                      <td>{yen.format(row.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="assets-heading" aria-busy={assets.loading}>
        <h2 id="assets-heading">資産</h2>
        {assets.error && <p role="alert">資産を取得できませんでした。</p>}
        {assets.data === null && !assets.loading && !assets.error && (
          <p className="empty">資産のスナップショットはまだありません。</p>
        )}
        {assets.data && (
          <table>
            <caption>{assets.data.date} 時点</caption>
            <thead>
              <tr>
                <th scope="col">種類</th>
                <th scope="col">金額</th>
              </tr>
            </thead>
            <tbody>
              {assets.data.byCategory.map((row) => (
                <tr key={row.category}>
                  <th scope="row">{row.category}</th>
                  <td>{yen.format(row.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">合計</th>
                <td>{yen.format(assets.data.total)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </section>
    </main>
  );
}

function Tile({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="tile">
      <dt>{label}</dt>
      <dd>{yen.format(amount)}</dd>
    </div>
  );
}
