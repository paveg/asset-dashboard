# データモデル

テーブルごとに書き込む経路は 1 つだけです。

| テーブル                                                                                           | 書き込む経路                                   |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `accounts`, `transactions`, `asset_snapshots`, `holdings`, `holding_snapshots`, `card_withdrawals` | `POST /api/ingest` (`saveScrapeResult`)        |
| `card_settlement_accounts`, `recurring_flows`, `manual_flows`, `balance_floors`                    | 設定ルート (`repositories/forecast-config.ts`) |

`POST /api/ingest` は、`INGEST_SERVICE_TOKEN_CLIENT_ID` と一致する Access サービストークンからのリクエストだけを受け付けます。
読み取りルート、設定ルート、SPA は、Access でログインしたユーザーだけが使えます。
サービストークンで設定ルートを呼ぶと 403 になります。

`card_withdrawals` はカードの請求 (`statementMonth`) ごとに 1 行です。
`statementMonth` は利用月で、「11月利用分」なら `2026-11` です。
ingest は、取得した請求の引き落とし日、金額、確定済みかを上書きします。
引き落とし日が動いても、古い日付が過ぎていても、1 つの請求は 1 行のままです。
結果の `accounts` にある各カードについて、`fetchedAt` の JST の日付以降に引き落とす請求のうち、結果にないものを消します。
過去の引き落としは残ります。
結果に含まれないカードの引き落としは変わりません。

`balance_floors` は `account_id` が null の行を合計の最低残高とします。
一意インデックスのキーは、合計なら 0、口座ならその id です。
このため、合計と各口座の最低残高はそれぞれ 1 行までしか入りません。
