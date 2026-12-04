# API リファレンス

Worker (`apps/web/src/worker/app.ts`) が返す HTTP API です。
本文はすべて JSON です。
口座は D1 の id ではなく、取得元が付けた `externalId` で指定します。

## 認証

Worker はすべてのリクエストで Access の JWT (`Cf-Access-Jwt-Assertion` ヘッダー) を検証し、送り手を次の 2 種類に分けます。

| 送り手           | JWT のクレーム | 使えるルート                                  |
| ---------------- | -------------- | --------------------------------------------- |
| ユーザー         | `email`        | `POST /api/ingest` 以外のすべてのルートと SPA |
| サービストークン | `common_name`  | `POST /api/ingest` だけ                       |

- JWT がない、または検証に失敗したリクエストは 401 です。
- ユーザーが `POST /api/ingest` を呼ぶと 403 です。
- サービストークンがユーザー用のルートや SPA を呼ぶと 403 です。
- サービストークンの Client ID が `INGEST_SERVICE_TOKEN_CLIENT_ID` と一致しないときも、`POST /api/ingest` は 403 です。

ローカルで `ACCESS_DEV_BYPASS=true` にしたときの扱いは[設定値](configuration.md#worker-appsweb)にあります。

## ルート一覧

### 読み取り

| ルート                                                 | 返す内容                                                                                                                                               |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/summary?month=YYYY-MM`                       | その月の収入、支出、差額と、分類ごとの金額 (`byCategory`)。振替 (`isTransfer`) は含めません。`month` は必須です。                                      |
| `GET /api/transactions?month=YYYY-MM`                  | その月か、`from` から `to` までの明細。全種類の口座の取引を新しい順に返します。中身は下に書きます。                                                    |
| `GET /api/cashflow?from=YYYY-MM&to=YYYY-MM`            | `from` から `to` までの月ごとの収入、支出、差額。中身は下に書きます。                                                                                  |
| `GET /api/assets`                                      | 口座ごとの最新のスナップショットを分類 (`category`) ごとに合計した額と総額。スナップショットがなければ `null`。                                        |
| `GET /api/holdings`                                    | 口座ごとに最新日の保有銘柄と合計。評価額、取得額、損益、損益率、構成比を含みます。保有銘柄がなければ `null`。                                          |
| `GET /api/investment-history?months=12`                | 月ごとの評価額 (`value`) と取得額 (`cost`)                                                                                                             |
| `GET /api/net-worth-history`                           | 月ごとの資産合計 (`total`) と分類ごとの額 (`byCategory`)。MoneyForward の資産推移 (`asset_history`) から作ります。                                     |
| `GET /api/balance-sheet`                               | 資産、負債、純資産 (`netWorth`)。中身は下に書きます。                                                                                                  |
| `GET /api/cash-forecast?from=YYYY-MM-DD&to=YYYY-MM-DD` | 銀行ごとと合計の残高予測、振替の提案、引き落とし口座が未設定のカード、利用分を見込めないカード。中身は[残高予測の決まり](cash-forecast.md)にあります。 |

`GET /api/summary` と `GET /api/cashflow` の金額は次のとおりです。

- 数えるのは、種類が `bank`、`card`、`securities` の口座の取引だけです。電子マネーやポイントなど、ほかの種類の口座の取引は数えません。
- 計算対象外 (`excluded`) の取引は数えません。
- 収入 (`income`) は入金の合計、支出 (`expense`) は出金の合計、差額 (`net`) は収入から支出を引いた額です。返金のような支出の大分類への入金も収入に数えます。
- `byCategory` は分類ごとの入金と出金を相殺した額 (`amount`) です。マイナスが支出、プラスが収入で、合計は差額になります。分類は大分類 (`categoryMajor`) ですが、MoneyForward の大分類「収入」だけは中分類 (`categoryMinor`) ごとに分けます。ほかの大分類と中分類のない収入の `categoryMinor` は `null` です。額の小さい順に並べます。

`GET /api/cashflow` は次のとおりです。

- `from` と `to` は必須です。`to` は `from` 以降で、`from` を含めて 120 か月以内にします。外れると 400 です。
- `from` から `to` までの月をすべて、古い順に返します。取引のない月も、金額 0 で含めます。

```json
[
  { "month": "2026-10", "income": 320000, "expense": 254000, "net": 66000 },
  { "month": "2026-11", "income": 0, "expense": 0, "net": 0 }
]
```

`GET /api/transactions` は、MoneyForward の明細の写しを読むルートです。
クエリは次のとおりです。形式が合わないと 400 です。

| クエリ            | 意味                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `month`           | `YYYY-MM` の暦月です。`month` か、`from` と `to` の組のどちらかが必須です。                                     |
| `from`, `to`      | `YYYY-MM-DD` の日付で、その 2 日を含む期間です。`to` は `from` 以降で、`from` から 366 日以内にします。         |
| `account`         | その口座 (`externalId`) の取引だけにします。                                                                    |
| `category`        | その大分類 (`categoryMajor`) の取引だけにします。                                                               |
| `kind`            | `income` は振替でない入金、`expense` は振替でない出金、`transfer` は振替だけにします。                          |
| `q`               | 内容 (`description`) にこの文字列を含む取引だけにします。英字の大文字と小文字は区別しません。100 文字までです。 |
| `includeExcluded` | `true` にすると、計算対象外の取引も含めます。既定は `false` です。                                              |

- 既定では、計算対象外の取引のうち振替でないものを除きます。振替は計算対象外でも返します。MoneyForward では振替のほとんどが計算対象外で、除くと振替が見えなくなるためです。
- 口座の種類は問いません。電子マネーやポイントの取引も返します。
- 日付の新しい順に並べます。
- `month` と `from`・`to` を両方付けたとき、`from` か `to` の片方だけのときは 400 です。
- 明細の画面 (`/transactions`) は、期間の取引を計算対象外も含めてまとめて読み、絞り込みは画面で行います。画面の URL には、このルートにない絞り込みもあります。
  - `minor` は中分類です。値が空なら、中分類のない取引だけにします。
  - `counted=true` は、収支に数える取引だけにします。銀行、カード、証券口座の取引のうち、振替でも計算対象外でもないものです。
  - `billed=true` は、カードの請求に入る取引だけにします。計算対象外でない取引と、カードから出ていく振替です。銀行からの支払いである、カードに入ってくる振替は除きます。カードの引き落としの見込みが足し合わせる取引と同じです。
  - `id` は取引の `externalId` で、繰り返して付けた取引だけにします。100 個までで、それより多いと付けなかったものとして扱います。
  - 収支の分類と月、カードの引き落としの見込み、残高予測の「見込み」から開くリンクは、これらを使って、その額のもとになった取引だけを並べます。

```json
{
  "from": "2026-11-01",
  "to": "2026-11-30",
  "moneyforwardUrl": "https://moneyforward.com/cf?from=2026/11/01&month=11&year=2026",
  "readAt": "2026-12-03T15:52:00.000Z",
  "transactions": [
    {
      "externalId": "mf-...",
      "date": "2026-11-27",
      "amount": -30000,
      "description": "口座振替 カード",
      "categoryMajor": "振替",
      "categoryMinor": null,
      "isTransfer": true,
      "excluded": true,
      "account": { "externalId": "mf-...", "name": "A銀行", "type": "bank" },
      "counterpart": { "externalId": "mf-...", "name": "Aカード", "type": "card" }
    }
  ]
}
```

- `account` は取引の口座で、`counterpart` は振替の相手の口座です。相手が分からなければ `null` です。`type` の値は[データモデル](data-model.md#accounts)にあります。
- `from` と `to` は返した期間です。`month` で頼んだときは、その月の 1 日と末日です。
- `moneyforwardUrl` は MoneyForward の `/cf` で `from` の月を開く URL です。形は `/cf` の CSV ダウンロードのリンクにならっています。実際の MoneyForward で開けるかはまだ確かめていません。
- `readAt` は、この期間の写しがいつの時点のものかを表します。期間の日ごとに MoneyForward の `/cf` で最後に読んだ時刻を見て、そのうち最も古い時刻を返します。UTC の ISO 8601 です。
  - 今日 (JST) より後の日はまだ明細がないので、数えません。
  - 一度も読んだ記録のない日が 1 日でもあれば `null` です。期間がすべて今日より後のときも `null` です。
  - 読んだ記録は[データモデル](data-model.md#cash_flow_reads)にあります。

`GET /api/cash-forecast` の期間は次のとおりです。

- `from` を省くと JST の今日です。
- `to` を省くと `from` の翌月の末日です。今の利用期間の見込みは翌月に引き落とされることが多いので、それも予測に入るようにしています。
- `to` は `from` 以降で、`from` から 366 日以内にします。外れると 400 です。

`GET /api/investment-history` は次のとおりです。

- `months` は 1 から 120 の整数で、省くと 12 です。
- 保有銘柄のスナップショットがある月のうち直近 `months` か月分を、古い順に返します。
- 各月の値は、口座ごとにその月以前の最後のスナップショットを足したものです。その月の最後の取得で漏れた口座も、それより前の最後のスナップショットで数えます。
- `date` は足したスナップショットのうち最も新しい日付、`oldestDate` は最も古い日付です。`GET /api/assets` の `date` と `oldestDate` も同じ意味です。

`GET /api/net-worth-history` は次のとおりです。

- 資産推移に載っている月を、古い順にすべて返します。`months` (1 から 1200 の整数) を付けると、直近 `months` か月分だけです。
- 各月の値は、その月で最も新しい日付 (`date`) の分類をすべて足した額です。今月なら最後に取得した日、過去の月なら月末です。
- `byCategory` は、その日付の分類 (`category`) ごとの額 (`amount`) です。額の大きい順に並べます。額が同じなら分類名の順です。額はマイナスのこともあります。
- `total` は `byCategory` の額の合計です。

```json
{
  "month": "2026-11",
  "date": "2026-11-30",
  "total": 2120000,
  "byCategory": [
    { "category": "預金・現金", "amount": 1120000 },
    { "category": "投資信託", "amount": 1000000 }
  ]
}
```

`GET /api/balance-sheet` は次のとおりです。

- `assets` は資産推移 (`asset_history`) の最も新しい日付の、分類ごとの額です。
- `liabilities` は負債 (`liability_snapshots`) の最も新しい日付の一覧を、種類 (`category`) ごとにまとめたものです。各行は名称 (`name`)、金融機関 (`institution`)、残高 (`amount`) です。その日の一覧が空なら、`date` はその日で `total` は 0 です。
- 資産と負債は取得のしかたが違うので、それぞれに自分の `date` があります。データがない側は `date` が `null`、`total` が 0 です。
- `netWorth` は資産の合計から負債の合計を引いた額です。

### 設定の書き込み

| ルート                                      | 動作                                     | 成功時 |
| ------------------------------------------- | ---------------------------------------- | ------ |
| `GET /api/banks`                            | 銀行口座を一覧する                       | 200    |
| `GET /api/card-settlements`                 | カードと引き落としの設定を一覧する       | 200    |
| `PUT /api/card-settlements/:cardExternalId` | カードの引き落とし口座とルールを設定する | 200    |
| `GET /api/recurring-flows`                  | 毎月の入出金を一覧する                   | 200    |
| `POST /api/recurring-flows`                 | 毎月の入出金を追加する                   | 201    |
| `PUT /api/recurring-flows/:id`              | 毎月の入出金を本文の内容で置き換える     | 200    |
| `DELETE /api/recurring-flows/:id`           | 毎月の入出金を消す                       | 204    |
| `GET /api/manual-flows`                     | 1 回だけの入出金を一覧する               | 200    |
| `POST /api/manual-flows`                    | 1 回だけの入出金を追加する               | 201    |
| `DELETE /api/manual-flows/:id`              | 1 回だけの入出金を消す                   | 204    |
| `PUT /api/balance-floors`                   | 合計か銀行の最低残高を設定する           | 200    |

本文の項目は次のとおりです。
金額は円単位の整数で、入金が正、出金が負です。
`accountExternalId` と `bankExternalId` には銀行口座 (`type` が `bank`) を指定します。

| ルート                      | 本文                                                                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| `card-settlements`          | `bankExternalId`、`billing` (省くと `null`)                                                               |
| `recurring-flows`           | `accountExternalId`、`dayOfMonth` (1 から 31)、`amount` (0 以外)、`description`、`active` (省くと `true`) |
| `manual-flows`              | `accountExternalId`、`date` (`YYYY-MM-DD`)、`amount` (0 以外)、`description`                              |
| `balance-floors` (合計)     | `{ "scope": "total", "floor": 300000 }`                                                                   |
| `balance-floors` (銀行ごと) | `{ "scope": "account", "accountExternalId": "...", "floor": 100000 }`                                     |

`card-settlements` の本文は、たとえば次のとおりです。

```json
{
  "bankExternalId": "...",
  "billing": { "closingDay": 31, "withdrawalDay": 27, "withdrawalMonthOffset": 1 }
}
```

- `closingDay` と `withdrawalDay` は 1 から 31 です。31 は月末を表します。
- `withdrawalMonthOffset` は 1 (翌月) か 2 (翌々月) です。
- `billing` を省くか `null` にすると、ルールを消して引き落とし口座だけを設定します。
- `GET /api/card-settlements` は、設定していないカードも含めて全カードを返します。
- 各カードの `billing` は、見込みに使うルールです。設定したルールは `{ "source": "configured", "rule": { ... } }`、推定したルールは `{ "source": "inferred", "rule": { ... }, "earliestClosingDay": null, "matchedMonths": 5, "checkedMonths": 6 }` の形です。ほかの形と推定の決まりは[残高予測の決まり](cash-forecast.md#締め日の推定)にあります。
- 各カードの `bank` は引き落とし口座で、`{ "externalId": "...", "source": "configured" }` の形です。`source` は、設定した口座なら `configured`、口座振替の履歴から推定した口座なら `derived` です。設定も推定もできなければ `bank` は `null` です。推定の決まりは[残高予測の決まり](cash-forecast.md#引き落とし口座の推定)にあります。

`GET /api/cash-forecast` のカードの引き落としには `basis` が付き、取り込んだ請求か利用明細からの見込みかが分かります。中身は[残高予測の決まり](cash-forecast.md#カードの引き落とし)にあります。
取引から予測したローンの返済は、`kind` が `loan_repayment` のイベントです。中身は[残高予測の決まり](cash-forecast.md#ローンの返済)にあります。
取引から予測した給与などの入金は、`kind` が `income` のイベントで、`amount` は正です。中身は[残高予測の決まり](cash-forecast.md#給与などの入金)にあります。
取引から予測したそのほかの定期的な入出金は、`kind` が `periodic` のイベントです。自分の銀行口座どうしの移動は、定額の自動振替だけを予測します。どちらの銀行もまだ取り込んでいなければ、出ていく銀行と入ってくる銀行の両方で同じ日に予測し、合計には入れません。片方の銀行が取り込み済みなら、もう片方だけを予測し、合計にも入れます。中身は[残高予測の決まり](cash-forecast.md#定期的な入出金)にあります。

### 取り込み

`POST /api/ingest` は crawler が送る `ScrapeResult` を保存します。
型は `packages/db/src/types.ts` の `scrapeResultSchema` です。
取引の `counterpartAccountExternalId` は振替の相手の口座で、結果の `accounts` にある口座を指定します。相手が分からなければ `null` にします。省くと 400 です。省いた取引を `null` として上書きすると、保存済みの相手の口座が消え、推定した引き落とし口座も消えるためです。
取引の `excluded` は MoneyForward の計算対象外です。省くと、保存済みの取引の値は変えず、新しい取引は `false` にします。`excluded` のない古い crawler が、計算対象外の振替を数える取引に戻さないためです。
`cashFlowCoverage` は、結果が `/cf` の行をすべて載せている期間 (`periods`) と口座 (`accountExternalIds`) です。この期間とこの口座の保存済みの取引のうち、結果にないものを明細と集計から外します。省くと、どの取引も外しません。
ページが途中までしか表示されなかったように見える期間は、外さずに応答の `deletionSkipped` に入れます。決まりは[データモデル](data-model.md#transactions)にあります。
`liabilities` はその日の負債の一覧 (`date` と `items`) で、一覧が空でも送ります。一覧を送らないリクエストでは `null` にし、保存済みの一覧はそのまま残ります。
成功すると、保存した口座、取引、スナップショット、保有銘柄、保有銘柄のスナップショット、カード引き落とし、資産推移、負債の件数を返します。負債の件数は一覧の行数で、`null` のときは 0 です。
`deletionSkipped` は外さなかった期間ごとの `start`、`end` と件数です。`stored` は期間の表示中の取引、`missing` はそのうち結果にないもの、`listed` は結果にある期間の取引の件数です。
保存の決まりは[データモデル](data-model.md)にあります。

## エラー

| 状況                                             | ステータス |
| ------------------------------------------------ | ---------- |
| JWT がない、または検証に失敗した                 | 401        |
| 送り手の種類がルートと合わない                   | 403        |
| パスのカードや id が見つからない                 | 404        |
| `/api/` で始まる未定義のルート                   | 404        |
| クエリか本文の形式が不正                         | 400        |
| 本文の口座が見つからない、または銀行口座ではない | 400        |
