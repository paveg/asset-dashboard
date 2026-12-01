# asset-dashboard

家計の取引と資産残高を集めて表示する個人用ダッシュボードです。
crawler がデータを取得して Worker に送り、Worker が Cloudflare D1 に保存します。
ブラウザは同じ Worker から SPA と読み取り API を受け取ります。
設計は [hiroppy/mf-dashboard](https://github.com/hiroppy/mf-dashboard) を参考にしています。
MoneyForward ME のログイン手順とページの読み方は mf-dashboard (MIT License) から移植しました。[NOTICE](NOTICE) を参照してください。

## 構成

```mermaid
flowchart LR
  crawler["apps/crawler<br/>Source から ScrapeResult を取得"]
  browser["ブラウザ"]
  access["Cloudflare Access"]
  worker["apps/web<br/>Hono Worker"]
  d1[("D1")]
  assets["Workers Static Assets<br/>Vite SPA"]

  crawler -- "POST /api/ingest<br/>サービストークン" --> access
  browser -- "GET / と /api/*<br/>設定の書き込み<br/>ユーザーログイン" --> access
  access -- "Cf-Access-Jwt-Assertion" --> worker
  worker -- "repositories/ で書き込み<br/>/api/ingest と設定ルート" --> d1
  worker -- "queries/ で読み取り" --> d1
  worker --> assets
```

| パス           | 役割                                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/db`  | Drizzle スキーマ、マイグレーション、`ScrapeResult` の型と valibot パーサー。`queries/` は読み取り専用、`repositories/` は書き込み専用です。`domain/` は DB に触れない純粋関数 (残高予測と日付計算) です。 |
| `apps/web`     | Cloudflare Worker。全ルートで Access の JWT を検証し、SPA と API を返します。                                                                                                                             |
| `apps/crawler` | `Source` からデータを取得し、`/api/ingest` に POST します。D1 には直接触れません。                                                                                                                        |

テーブルごとに書き込む経路は 1 つだけです。

| テーブル                                                                                           | 書き込む経路                                   |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `accounts`, `transactions`, `asset_snapshots`, `holdings`, `holding_snapshots`, `card_withdrawals` | `POST /api/ingest` (`saveScrapeResult`)        |
| `card_settlement_accounts`, `recurring_flows`, `manual_flows`, `balance_floors`                    | 設定ルート (`repositories/forecast-config.ts`) |

`POST /api/ingest` は、`INGEST_SERVICE_TOKEN_CLIENT_ID` と一致する Access サービストークンからのリクエストだけを受け付けます。
読み取りルート、設定ルート、SPA は、Access でログインしたユーザーだけが使えます。
サービストークンで設定ルートを呼ぶと 403 になります。

## API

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

## 残高予測の決まり

- 銀行の残高は、その口座の最新の `asset_snapshots` の合計です。その日付 `balanceDate` の終わりの残高とみなします。
- `balanceDate` 以前の入出金は、すでに残高に入っているので数えません。`balanceDate` の翌日から `to` までの入出金を日付順に足します。
- 予測の期間は `effectiveFrom` から `to` までです。`effectiveFrom` はふつう `from` です。`from` が `balanceDate` より前なら、予測は先のことだけを扱うので `balanceDate` になります。
- `startBalance` は `effectiveFrom` の始まりの残高です。`balanceDate` の翌日から `effectiveFrom` の前日までの入出金を含みます。`events`、`minBalance`、`minDate`、`floorBreachDate` は期間の中だけで求めます。
- スナップショットのない銀行は `balanceDate` が null で、`from` に残高 0 から始まります。
- 合計は、銀行ごとの `effectiveFrom` のうち最も遅い日から始まります。
- カードの引き落としは、`card_settlement_accounts` で設定した銀行から出ていきます。
- 引き落とし口座が未設定のカードの引き落としは、どの銀行の残高も動かさず、`unmappedCards` に並びます。合計には、どれかの銀行の `balanceDate` のうち最も遅い日より後の引き落としとして数えます。合計のイベントでは `accountExternalId` が null です。
- 毎月の入出金の日が月の日数を超えるときは、その月の最終日に動かします。31 日の入出金は 11 月なら 30 日、2 月なら 28 日か 29 日です。
- 同じ日の入出金は金額の小さい順に並べます。出金が入金より先に来るので、その日の最低残高がイベントとして現れます。
- 最低残高を設定していない銀行と合計の最低残高は 0 です。
- 振替の提案 (`suggestions`) は、最低残高を下回る銀行ごとに 1 つです。期限の早い銀行から順に、ほかの銀行の余裕から不足額 (`shortfall`) を集めます。余裕は、期間中の最低残高が自分の最低残高を超える額です。余裕のいちばん大きい銀行から取り、1 つで足りなければ次の銀行に分けます (`transfers`)。余裕は振替のたびに減るので、出した銀行が最低残高を下回ることはありません。余裕を使い切っても足りない額は `uncovered` です。期限は残高が初めて最低残高を下回る日の前日で、その日がその銀行の `effectiveFrom` より前なら `effectiveFrom` です。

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

## コマンド

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

テストは `@cloudflare/vitest-plugin` を使い、workerd 上の D1 に対して実行します。

## ローカルで動かす

1. `apps/web/.dev.vars.example` を `apps/web/.dev.vars` にコピーし、`ACCESS_DEV_BYPASS=true` の行のコメントを外します。
2. ローカルの D1 にマイグレーションを適用します。

   ```sh
   pnpm --filter @asset-dashboard/web db:migrate
   ```

3. SPA をビルドしてから Worker を起動します。`wrangler dev` は `apps/web/dist` を配信します。

   ```sh
   pnpm --filter @asset-dashboard/web build
   pnpm --filter @asset-dashboard/web dev:worker
   ```

4. 別のターミナルで crawler を実行します。fixture は 2026-12-01 (JST) に取得した想定のデータです。2025-12 から 2026-11 の月末残高と保有銘柄、12 月のカード引き落としを、取引の月ごとに 12 回に分けて送ります。

   ```sh
   ASSET_DASHBOARD_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler start --source fixture
   ```

5. fixture に合わせた設定を書き込みます。カードの引き落とし口座、毎月と 1 回だけの入出金、最低残高を設定ルート経由で書きます。何度実行しても入出金は重複しません。

   ```sh
   ASSET_DASHBOARD_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler seed:dev-config
   ```

   12 月の予測では、サンプル銀行の残高が 12-10 に 48,200 円まで下がり、最低残高 100,000 円を下回ります。
   サンプルネット銀行から 51,800 円を 12-09 までに移す提案が出ます。

   ```sh
   curl "http://localhost:8787/api/cash-forecast?from=2026-12-01&to=2026-12-31"
   ```

6. http://localhost:8787 を開きます。
   SPA を編集するときは `pnpm --filter @asset-dashboard/web dev` を使います。
   Vite が `/api` を `wrangler dev` に転送します。

`ACCESS_DEV_BYPASS=true` は、`localhost` と `127.0.0.1` へのリクエストに限り JWT の検証を省きます。
crawler はローカルの URL に送るとき `X-Dev-Identity: service` を付け、ingest 用のサービストークンとして扱われます。

スキーマを変えたら `pnpm --filter @asset-dashboard/db generate` でマイグレーションを作ります。

## Cloudflare にデプロイする

`infra/` の OpenTofu が D1 データベース、Google ログインの Access アプリケーション、crawler 用のサービストークンを作ります。
Worker は `https://asset-dashboard.<サブドメイン>.workers.dev` で動きます。Access はこのホスト名へのリクエストをすべて Worker の前で検証します。
state はローカルの `infra/terraform.tfstate` に置き、パスフレーズから作った鍵で暗号化します。state と `infra/terraform.tfvars` は Git に入りません。

### 事前に用意するもの

画面ごとの操作と、OpenTofu が作るアプリケーションの種類やポリシーの中身は [docs/cloudflare-access.md](docs/cloudflare-access.md) にまとめています。

上から順に用意します。

1. Cloudflare の **Zero Trust** を有効にし、チーム名を決めます。チームドメインは `https://<チーム名>.cloudflareaccess.com` です。
2. Google Cloud Console で OAuth クライアントを作ります。種類は **ウェブ アプリケーション** です。
   - 承認済みの JavaScript 生成元は `https://<チーム名>.cloudflareaccess.com` です。
   - 承認済みのリダイレクト URI は `https://<チーム名>.cloudflareaccess.com/cdn-cgi/access/callback` です。
   - OAuth 同意画面の公開ステータスが「テスト」なら、ログインを許可するアドレスをテストユーザーに追加します。
3. Cloudflare で API トークンを作ります。**Account Resources** はこのアカウントだけにし、次の権限を付けます。

   | 種類    | 権限                       | アクセス |
   | ------- | -------------------------- | -------- |
   | Account | D1                         | Edit     |
   | Account | Access: Apps               | Edit     |
   | Account | Access: Policies           | Edit     |
   | Account | Access: Identity Providers | Edit     |
   | Account | Access: Service Tokens     | Edit     |
   | Account | Access: Organizations      | Read     |

   この中に選べない権限があれば、`Access: Apps and Policies` の Edit と `Access: Organizations, Identity Providers, and Groups` の Edit で代えます。

4. 1Password に専用の保管庫 `asset-dashboard` を作り（`op vault create asset-dashboard`）、項目 `asset-dashboard` を作って次のフィールドを入れます。最初からある `Personal` などの保管庫にはサービスアカウントの権限を付けられないので、launchd で crawler を動かすときに読めるよう専用にします。保管庫か項目の名前を変えるときは `infra/op.env` も書き換えます。

   | フィールド              | 値                                                                                 |
   | ----------------------- | ---------------------------------------------------------------------------------- |
   | `tofu-state-passphrase` | state を暗号化するパスフレーズ。16 文字以上です。なくすと state を復号できません。 |
   | `cloudflare-api-token`  | 手順 3 の API トークン                                                             |
   | `google-client-id`      | 手順 2 のクライアント ID                                                           |
   | `google-client-secret`  | 手順 2 のクライアント シークレット                                                 |

5. `infra/terraform.tfvars.example` を `infra/terraform.tfvars` にコピーし、アカウント ID、`workers.dev` のサブドメイン、ログインを許可する Google アカウントを書きます。
6. OpenTofu はリポジトリの `mise.toml` で 1.13.10 に固定しています。初回だけ `mise trust && mise install` を実行します。CI も同じバージョンです。続けて `pnpm --filter @asset-dashboard/web exec wrangler login` で wrangler にログインします。デプロイは wrangler のログインを使い、手順 3 の API トークンは使いません。

### OpenTofu を適用する

`init` もパスフレーズを読むので、どのコマンドも `op run` の下で実行します。

```sh
op run --env-file=infra/op.env -- tofu -chdir=infra init
op run --env-file=infra/op.env -- tofu -chdir=infra apply
```

適用したら、crawler 用のサービストークンの Client ID と Client Secret を 1Password の項目に直接書き込みます。値は画面にもクリップボードにも出しません。

```sh
op item edit asset-dashboard --vault asset-dashboard "crawler-client-id[text]=$(op run --env-file=infra/op.env -- tofu -chdir=infra output -raw service_token_client_id)"
op item edit asset-dashboard --vault asset-dashboard "crawler-client-secret[password]=$(op run --env-file=infra/op.env -- tofu -chdir=infra output -raw service_token_client_secret)"
```

crawler の `ASSET_DASHBOARD_URL` は出力の `worker_url` で、`apps/crawler/op-refs` に書いてあります。
`CF_ACCESS_CLIENT_ID` と `CF_ACCESS_CLIENT_SECRET` は `op-refs` がこの 2 つのフィールドを参照します。
サービストークンの有効期限は 1 年です。

### Worker をデプロイする

```sh
op run --env-file=infra/op.env -- apps/web/scripts/deploy.sh
```

`deploy.sh` は `tofu output` から D1 の ID と Worker の 3 つの変数を読み、一時ファイル `apps/web/wrangler.deploy.json` を作ります。
続けて SPA をビルドし、`wrangler d1 migrations apply --remote` と `wrangler deploy` をこのファイルで実行します。終わると一時ファイルを消します。
`wrangler deploy` は渡した設定にない変数を Worker から消すので、3 つの変数は毎回まとめて渡します。ダッシュボードで変数を足しても次のデプロイで消えます。
`wrangler.jsonc` の `database_id` はローカル用の仮の値のままにします。Worker 名と D1 の名前は、OpenTofu が `wrangler.jsonc` から読みます。

## MoneyForward ME から取得する

`--source moneyforward` は Playwright の Chromium で MoneyForward ME を開き、次のページを読みます。

| ページ                    | 取得するもの                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| トップページ              | 口座の一覧。分類が `銀行` なら `bank`、`カード` なら `card`、`証券` なら `securities` で、ほかは読みません。    |
| `/cf`                     | 直近 `--months` 期間 (既定は 2) の入出金。計算対象外の行は読みません。振替は `isTransfer` です。                |
| `/bs/portfolio`           | 口座と分類ごとの残高、株式と投資信託の評価額、取得額 (評価額 − 評価損益)、前日比。日付は取得した日 (JST) です。 |
| カードの `/accounts/show` | 次の引き落とし日と金額。`statementMonth` はページにある「YYYY年M月分」、なければ引き落とし日の前月です。        |

グループを選んでいると見える口座が限られるので、読む間だけ「グループ選択なし」に切り替え、終わったら元に戻します。
ログインした状態は `~/Library/Application Support/asset-dashboard/moneyforward-state.json` (パーミッション 0600、`MF_STATE_PATH` で変更可) に保存し、次からはワンタイムパスワードなしで使います。
同じ日に何度実行しても、ingest は同じ行を上書きするだけです。

認証情報は `apps/crawler/op-refs` の 1Password 参照を `op run` が実行時に解決します。リポジトリにもログにも値は残りません。

### 1Password に MoneyForward の項目を作る

保管庫 `asset-dashboard` にログイン項目 `moneyforward` を作ります。パスワードはシェルの履歴に残らないよう `read` で入力します。

```sh
op item create --vault asset-dashboard --category login --title moneyforward --url https://moneyforward.com "username=<メールアドレス>"
read -rs "MF_PASSWORD?MoneyForward のパスワード: " && op item edit moneyforward --vault asset-dashboard "password=$MF_PASSWORD"; unset MF_PASSWORD
```

MoneyForward の二段階認証の設定で表示される QR コードを、1Password アプリでこの項目の「ワンタイムパスワード」として読み取ります。
フィールド名は `one-time password` にします。日本語の画面では「ワンタイムパスワード」という名前になることがあるので、そのときは名前を変えます。
次のコマンドで 6 桁のコードが出れば設定できています。

```sh
op read "op://asset-dashboard/moneyforward/one-time password?attribute=otp"
```

### 初めて実行する

```sh
pnpm install
pnpm --filter @asset-dashboard/crawler exec playwright install chromium
```

まず `--dry-run` で確かめます。件数と日付の範囲だけを表示し、金額や名前は出さず、Worker にも送りません。`--headed` を付けるとブラウザの画面が見えます。

```sh
op run --env-file=apps/crawler/op-refs -- node apps/crawler/src/run.ts --source moneyforward --dry-run --headed
```

結果が正しければ Worker に送ります。初回は `--months 12` で 1 年分の入出金を読み、取引の月ごとに分けて POST します。

```sh
op run --env-file=apps/crawler/op-refs -- node apps/crawler/src/run.ts --source moneyforward --months 12
```

`op run` はワンタイムパスワードを起動時に一度だけ読みます。ログインが遅れてコードが切り替わると MoneyForward が受け付けないので、そのときはもう一度実行します。保存したログイン状態が有効な間はコードを使いません。

### 毎日 06:30 と 15:30 に実行する

launchd から `op run` を使うため、保管庫 `asset-dashboard` を読めるサービスアカウントを作り、トークンをログインキーチェーンに入れます。トークンは作成時に一度だけ表示されます。

```sh
op service-account create asset-dashboard-crawler --vault asset-dashboard:read_items
security add-generic-password -U -a "$USER" -s asset-dashboard-op-service-account -T /usr/bin/security -w
```

`security` がトークンの入力を求めます。続けて LaunchAgent を入れます。何度実行してもエージェントは 1 つのままです。

```sh
apps/crawler/launchd/install.sh
launchctl kickstart -k "gui/$(id -u)/com.asset-dashboard.crawler"
tail -f ~/Library/Logs/asset-dashboard/crawler.log
```

`install.sh` はそのとき見つかった `node` と `op` の場所を PATH として plist に書きます。Node.js を入れ替えたら、もう一度実行します。
Mac が眠っていた時刻の実行は、起きたときに 1 回だけ行われます。外すときは `apps/crawler/launchd/uninstall.sh` を実行します。

## 環境変数

Worker (`apps/web`):

| 変数                             | 内容                                                                  |
| -------------------------------- | --------------------------------------------------------------------- |
| `ACCESS_TEAM_DOMAIN`             | Access のチームドメイン。例: `https://your-team.cloudflareaccess.com` |
| `ACCESS_AUD`                     | Access アプリケーションの AUD タグ                                    |
| `INGEST_SERVICE_TOKEN_CLIENT_ID` | ingest を許可するサービストークンの Client ID                         |
| `ACCESS_DEV_BYPASS`              | ローカル専用。`true` のときだけ有効                                   |

crawler (`apps/crawler`、`apps/crawler/.env` があれば読み込みます):

| 変数                      | 内容                                                              |
| ------------------------- | ----------------------------------------------------------------- |
| `ASSET_DASHBOARD_URL`     | Worker の URL                                                     |
| `CF_ACCESS_CLIENT_ID`     | Access サービストークンの Client ID。ローカル以外では必須         |
| `CF_ACCESS_CLIENT_SECRET` | Access サービストークンの Client Secret。ローカル以外では必須     |
| `MF_EMAIL`                | MoneyForward ME のメールアドレス                                  |
| `MF_PASSWORD`             | MoneyForward ME のパスワード                                      |
| `MF_TOTP`                 | ワンタイムパスワード (6 桁)。ログインで求められたときだけ使います |
| `MF_STATE_PATH`           | ログイン状態の保存先。既定は上のとおりです                        |
