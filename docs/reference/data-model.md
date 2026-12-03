# データモデル

D1 のテーブルと、それぞれに書き込むコードの一覧です。
スキーマは `packages/db/src/schema.ts`、マイグレーションは `packages/db/migrations/` にあります。

## テーブルと書き込む経路

どのテーブルも、書き込む経路は 1 つだけです。
理由は[設計の背景](../explanation/design.md)に書いています。

| テーブル                                                                                                            | 書き込む経路                                                              |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `accounts`, `transactions`, `asset_snapshots`, `holdings`, `holding_snapshots`, `card_withdrawals`, `asset_history` | `POST /api/ingest` (`packages/db/src/repositories/save-scrape-result.ts`) |
| `card_settlement_accounts`, `recurring_flows`, `manual_flows`, `balance_floors`                                     | 設定ルート (`packages/db/src/repositories/forecast-config.ts`)            |

読み取りルートは `packages/db/src/queries/` の関数を使います。

## 取り込み (`saveScrapeResult`)

- 1 回の `ScrapeResult` を 1 つの D1 バッチで保存します。全部が保存されるか、何も保存されないかのどちらかです。
- 既存の行は、外部 id か主キーが同じなら上書きします。同じ結果を何度送っても、行は同じになります。

## `card_withdrawals`

- カードの請求 1 件 (`statementMonth`) ごとに 1 行です。
- `statementMonth` は利用月です。「11月利用分」なら `2026-11` です。
- `amount` は引き落とす額で、正の値です。
- 取り込みのたびに、引き落とし日 (`date`)、金額 (`amount`)、確定済みか (`confirmed`) を上書きします。引き落とし日が変わっても、元の日付が過ぎていても、1 件の請求は 1 行のままです。
- 結果の `accounts` に入っているカードについては、`fetchedAt` を JST にした日付以降の引き落としのうち、結果にないものを消します。それより前の引き落としは残ります。
- 結果の `accounts` に入っていないカードの引き落としは変えません。

## `asset_history`

- MoneyForward の「資産の時系列推移」に載っている、日付と資産の分類 (`預金・現金`、`投資信託` など) ごとの合計額です。主キーは (`date`, `category`) です。
- `asset_snapshots` は crawler が取った日の口座ごとの残高なので、crawler を動かし始めた日より前はありません。`asset_history` は MoneyForward が持っている分だけさかのぼれます。
- 取り込みでは、結果にある日付の行をいったん消してから入れ直します。その日付で結果にない分類は消え、結果にない日付の行はそのまま残ります。
- 直近の日付は日ごと、それより前は月末だけです。前月の日ごとの行は、次の月になってもそのまま残ります。

## `balance_floors`

- `account_id` が `null` の行は、全銀行の合計の最低残高です。
- 一意インデックス `balance_floors_scope_unique` のキーは、合計なら 0、口座ならその id です。そのため、合計と各口座の最低残高はそれぞれ 1 行までです。
