# データモデル

D1 のテーブルと、それぞれに書き込むコードの一覧です。
スキーマは `packages/db/src/schema.ts`、マイグレーションは `packages/db/migrations/` にあります。

## テーブルと書き込む経路

どのテーブルも、書き込む経路は 1 つだけです。
理由は[設計の背景](../explanation/design.md)に書いています。

| テーブル                                                                                                                                                      | 書き込む経路                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `accounts`, `transactions`, `asset_snapshots`, `holdings`, `holding_snapshots`, `card_withdrawals`, `asset_history`, `liability_snapshots`, `cash_flow_reads` | `POST /api/ingest` (`packages/db/src/repositories/save-scrape-result.ts`) |
| `card_settlement_accounts`, `recurring_flows`, `manual_flows`, `balance_floors`                                                                               | 設定ルート (`packages/db/src/repositories/forecast-config.ts`)            |

読み取りルートは `packages/db/src/queries/` の関数を使います。

## 取り込み (`saveScrapeResult`)

- 1 回の `ScrapeResult` を 1 つの D1 バッチで保存します。全部が保存されるか、何も保存されないかのどちらかです。
- 既存の行は、外部 id か主キーが同じなら上書きします。同じ結果を何度送っても、行は同じになります。

## `accounts`

- `type` は MoneyForward のトップページで口座が並ぶ分類から決めます。

| 分類                               | `type`       |
| ---------------------------------- | ------------ |
| 銀行                               | `bank`       |
| カード                             | `card`       |
| 証券                               | `securities` |
| 財布                               | `wallet`     |
| 電子マネー・プリペイド             | `emoney`     |
| ポイント                           | `point`      |
| 通販                               | `ecommerce`  |
| 暗号資産・FX、暗号資産・FX・貴金属 | `crypto`     |
| 年金                               | `pension`    |
| 携帯                               | `mobile`     |
| サービス連携                       | `service`    |
| 上のどれでもない分類               | `other`      |

- 集計、残高、残高予測が読むのは、`type` が `bank`、`card`、`securities` の口座だけです。ほかの種類の口座は、MoneyForward の明細の写しとして持つだけです。
- ほかの種類の口座の残高 (`asset_snapshots`) と保有銘柄は取り込みません。

## `transactions`

- MoneyForward の `/cf` の明細の写しです。MoneyForward が正で、ここでは編集しません。
- `excluded` は MoneyForward の計算対象外です。集計と残高予測は、計算対象外の取引を数えません。ただし振替は計算対象外でも読みます。集計は振替をもともと数えず、残高予測は振替の相手で口座どうしのつながりを見るためです。
- 取引は消しません。取り込みでは、`cashFlowCoverage` の期間ごとに、その口座の保存済みの取引のうち結果にないものの `missing_since` に、その取り込みの `fetchedAt` を入れます。
- `missing_since` に値のある取引は、明細の一覧 (`GET /api/transactions`) にも、集計、残高予測、引き落とし口座の推定にも出しません。
- `missing_since` に値のある取引も、あとの結果に載れば上書きし、`missing_since` を `null` に戻します。MoneyForward が取引の日付を読んでいない月に動かしたときは、その月を読む取り込みで新しい日付のまま戻ります。
- 期間の `/cf` が 1 行もないとき、または期間の取引のうち結果にないものが 3 件と 2 割の多いほうを超えるときは、その期間の取引に `missing_since` を入れません。ページが途中までしか表示されなかったおそれが高いためです。Worker は `event: "deletion-skipped"` の警告を件数だけでログに出し、`POST /api/ingest` の応答の `deletionSkipped` にも入れます。MoneyForward で本当にまとめて消えた取引は、表示されたままです。
- 期間の外の取引と、`cashFlowCoverage` にない口座の取引には触りません。crawler が読まなかった月の取引は、MoneyForward で消されても表示されたままです。
- 計算対象外にされた取引は、次の取り込みで `excluded` が `true` になります。結果の取引に `excluded` がなければ、保存済みの値を変えません。新しい取引なら `false` です。
- `counterpart_account_id` は振替の相手の口座です。取得元が相手を既知の口座として示したときだけ値が入ります。相手が「未設定」のときや、名前で口座を決められないときは `null` です。
- 残高予測は、相手が `bank`、`card`、`securities` 以外の口座の振替を、相手が分からない振替として読みます。電子マネーへのチャージがその例です。
- 取り込みのたびに、ほかの列と一緒に上書きします。
- 引き落とし口座を設定していないカードは、この列から引き落とし口座を推定します。決まりは[残高予測の決まり](cash-forecast.md#引き落とし口座の推定)にあります。
- 残高予測は、銀行口座の取引の中分類 (`category_minor`) からローンの返済を見つけます。決まりは[残高予測の決まり](cash-forecast.md#ローンの返済)にあります。
- 残高予測は、振替の相手 (`counterpart_account_id`) の口座の種類で、カードへの支払いと銀行どうしの振替を見分けます。決まりは[残高予測の決まり](cash-forecast.md#定期的な入出金)にあります。
- 残高予測は、銀行口座の取引の大分類 (`category_major`) が「収入」のものから、給与などの毎月の入金を見つけます。決まりは[残高予測の決まり](cash-forecast.md#給与などの入金)にあります。

## `card_withdrawals`

- カードの請求 1 件 (`statementMonth`) ごとに 1 行です。
- `statementMonth` は利用月です。「11月利用分」なら `2026-11` です。
- `amount` は引き落とす額で、正の値です。
- 取り込みのたびに、引き落とし日 (`date`)、金額 (`amount`)、確定済みか (`confirmed`) を上書きします。引き落とし日が変わっても、元の日付が過ぎていても、1 件の請求は 1 行のままです。
- 結果の `accounts` に入っているカードについては、`fetchedAt` を JST にした日付以降の引き落としのうち、結果にないものを消します。それより前の引き落としは残ります。
- 結果の `accounts` に入っていないカードの引き落としは変えません。

## `cash_flow_reads`

- MoneyForward の `/cf` で明細を読んだ日ごとに 1 行持ち、その日を最後に読んだ時刻 (`fetched_at`) を入れます。時刻は取り込んだ結果の `fetchedAt` を UTC に直したものです。
- 取り込みのたびに、`cashFlowCoverage` の期間の日をすべて書きます。ただし、行が少なすぎて消すのを見送った期間 (`deletionSkipped`) は、読めたとはいえないので書きません。
- 結果が古い順に届いても、日ごとに新しいほうの時刻が残ります。
- `/cf` を読まなかった取り込みや、読まなかった月は書きません。行のない日は、読んだ記録がない日です。このテーブルができる前に取り込んだ明細も、次に読むまでは記録がありません。
- `GET /api/transactions` の `readAt` は、期間の日のうち最も古い時刻です。

## `card_settlement_accounts`

- カードごとに 1 行で、引き落とし口座 (`bank_account_id`) と引き落としのルールを持ちます。
- 口座振替の履歴から推定した引き落とし口座は、このテーブルに書き込みません。書き込むのは設定ルートだけです。
- ルールは `closing_day` (締め日)、`withdrawal_day` (引き落とし日)、`withdrawal_month_offset` (締めた月の何か月後に引き落とすか) の 3 列です。
- ルールの 3 列は、すべて値があるか、すべて `null` かのどちらかです。CHECK 制約 `card_settlement_accounts_billing_rule` で守っています。
- `closing_day` と `withdrawal_day` は 1 から 31 で、月にない日は月末として扱います。`withdrawal_month_offset` は 1 (翌月) か 2 (翌々月) です。
- `PUT /api/card-settlements/:cardExternalId` は行全体を置き換えます。本文に `billing` がなければルールは `null` になります。
- ルールがあるカードは、利用明細から引き落としの見込みを出します。決まりは[残高予測の決まり](cash-forecast.md#見込みの計算)にあります。

## `asset_history`

- MoneyForward の「資産の時系列推移」に載っている、日付と資産の分類 (`預金・現金`、`投資信託` など) ごとの合計額です。主キーは (`date`, `category`) です。
- `asset_snapshots` は crawler が取った日の口座ごとの残高なので、crawler を動かし始めた日より前はありません。`asset_history` は MoneyForward が持っている分だけさかのぼれます。
- 取り込みでは、結果にある日付の行をいったん消してから入れ直します。その日付で結果にない分類は消え、結果にない日付の行はそのまま残ります。
- 直近の日付は日ごと、それより前は月末だけです。前月の日ごとの行は、次の月になってもそのまま残ります。

## `liability_snapshots`

- MoneyForward の負債の一覧に載っている、カードの利用残高やローンの残高です。1 日 1 行で、主キーは `date` です。`items` に、その日の一覧の全行 (種類、名称、金融機関、残高) をページの順に JSON で入れます。
- MoneyForward には負債の推移がなく、見られるのはその時点の残高だけです。そこで crawler を動かした日 (JST) ごとに一覧をまるごと保存します。履歴は crawler を動かし始めた日から積み上がります。
- 一覧が空なら `items` が空の行を保存します。負債がなくなった日として残すためで、行を作らないと前の日の負債が残って見えます。
- 種類、名称、金融機関がすべて同じ負債も、別の行としてそのまま入れます。同じ発行元の 2 枚のカードが、どちらも「ご利用残高」と表示されることがあるためです。
- 取り込みでは、結果にある日付の行を一覧ごと置き換えます。その日のうちに返済して一覧から消えた負債は、その日の行からも消えます。結果に一覧がなければ (`liabilities` が `null`)、何も変えません。
- カードの利用残高はその時点の残高です。現金の残高予測は引き落としの見込みで支払いを数えるので、この表は読みません。

## `balance_floors`

- `account_id` が `null` の行は、全銀行の合計の最低残高です。
- 一意インデックス `balance_floors_scope_unique` のキーは、合計なら 0、口座ならその id です。そのため、合計と各口座の最低残高はそれぞれ 1 行までです。
