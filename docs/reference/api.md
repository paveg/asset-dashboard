# API

読み取りルートと設定ルートは、ユーザーとしてログインしたリクエストだけを受け付けます。
口座は `externalId` で指定します。

| ルート                                                                       | 内容                                                                                                                                                           |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/cash-forecast?from=YYYY-MM-DD&to=YYYY-MM-DD`                       | 銀行ごとと合計の残高予測、振替の提案、引き落とし口座が未設定のカード。`from` の既定値は JST の今日、`to` の既定値は `from` の月末です。期間は 366 日までです。 |
| `GET /api/holdings`                                                          | 口座ごとに最新日の保有銘柄の評価額、取得額、損益、構成比と合計。銘柄ごとにその日付 `date` が付きます。                                                         |
| `GET /api/investment-history?months=12`                                      | 月ごとの評価額と取得額                                                                                                                                         |
| `GET /api/net-worth-history?months=12`                                       | 月ごとの資産合計                                                                                                                                               |
| `PUT /api/card-settlements/:cardExternalId`                                  | カードの引き落とし口座を設定します。本文は `{ "bankExternalId": "..." }` です。                                                                                |
| `GET`, `POST /api/recurring-flows`, `PUT`, `DELETE /api/recurring-flows/:id` | 毎月の入出金 (`dayOfMonth` は 1 から 31、`amount` は入金が正、出金が負)                                                                                        |
| `GET`, `POST /api/manual-flows`, `DELETE /api/manual-flows/:id`              | 日付を指定した 1 回だけの入出金                                                                                                                                |
| `PUT /api/balance-floors`                                                    | 最低残高。本文は `{ "scope": "total", "floor": 300000 }` か `{ "scope": "account", "accountExternalId": "...", "floor": 100000 }` です。                       |

履歴の 2 ルートは、スナップショットがある直近 `months` か月 (1 から 120) を古い順に返します。
各月の値は、口座ごとにその月以前の最後のスナップショットを合計したものです。
その月の最後の取得で漏れた口座も、それより前の値で数えます。
`date` は合計した中で最も新しい日付、`oldestDate` は最も古い日付です。
`GET /api/assets` も、口座ごとの最新のスナップショットを合計し、`date` と `oldestDate` を返します。
パスの id や口座が見つからないときは 404 です。本文が不正なときと、本文の口座が見つからないか種類が違うときは 400 です。
