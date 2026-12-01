# money-daemon

家計の取引と資産残高を集めて表示する個人用ダッシュボードです。
crawler がデータを取得して Worker に送り、Worker が Cloudflare D1 に保存します。
ブラウザは同じ Worker から SPA と読み取り API を受け取ります。
設計は [hiroppy/mf-dashboard](https://github.com/hiroppy/mf-dashboard) を参考にしています。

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
  browser -- "GET / と /api/*<br/>ユーザーログイン" --> access
  access -- "Cf-Access-Jwt-Assertion" --> worker
  worker -- "repositories/ で書き込み<br/>/api/ingest のみ" --> d1
  worker -- "queries/ で読み取り" --> d1
  worker --> assets
```

| パス | 役割 |
| --- | --- |
| `packages/db` | Drizzle スキーマ、マイグレーション、`ScrapeResult` の型と valibot パーサー。`queries/` は読み取り専用、`repositories/` は書き込み専用です。 |
| `apps/web` | Cloudflare Worker。全ルートで Access の JWT を検証し、SPA と API を返します。 |
| `apps/crawler` | `Source` からデータを取得し、`/api/ingest` に POST します。D1 には直接触れません。 |

書き込むのは Worker の `POST /api/ingest` だけです。
このルートは、`INGEST_SERVICE_TOKEN_CLIENT_ID` と一致する Access サービストークンからのリクエストだけを受け付けます。
読み取りルートと SPA は、Access でログインしたユーザーだけが使えます。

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
   pnpm --filter @money-daemon/web db:migrate
   ```

3. SPA をビルドしてから Worker を起動します。`wrangler dev` は `apps/web/dist` を配信します。

   ```sh
   pnpm --filter @money-daemon/web build
   pnpm --filter @money-daemon/web dev:worker
   ```

4. 別のターミナルで crawler を実行します。fixture データ (2026-09 から 2026-11) を送ります。

   ```sh
   MONEY_DAEMON_URL=http://localhost:8787 pnpm --filter @money-daemon/crawler start
   ```

5. http://localhost:8787 を開きます。
   SPA を編集するときは `pnpm --filter @money-daemon/web dev` を使います。
   Vite が `/api` を `wrangler dev` に転送します。

`ACCESS_DEV_BYPASS=true` は、`localhost` と `127.0.0.1` へのリクエストに限り JWT の検証を省きます。
crawler はローカルの URL に送るとき `X-Dev-Identity: service` を付け、ingest 用のサービストークンとして扱われます。

スキーマを変えたら `pnpm --filter @money-daemon/db generate` でマイグレーションを作ります。

## 環境変数

Worker (`apps/web`):

| 変数 | 内容 |
| --- | --- |
| `ACCESS_TEAM_DOMAIN` | Access のチームドメイン。例: `https://your-team.cloudflareaccess.com` |
| `ACCESS_AUD` | Access アプリケーションの AUD タグ |
| `INGEST_SERVICE_TOKEN_CLIENT_ID` | ingest を許可するサービストークンの Client ID |
| `ACCESS_DEV_BYPASS` | ローカル専用。`true` のときだけ有効 |

crawler (`apps/crawler`、`apps/crawler/.env` があれば読み込みます):

| 変数 | 内容 |
| --- | --- |
| `MONEY_DAEMON_URL` | Worker の URL |
| `CF_ACCESS_CLIENT_ID` | Access サービストークンの Client ID。ローカル以外では必須 |
| `CF_ACCESS_CLIENT_SECRET` | Access サービストークンの Client Secret。ローカル以外では必須 |

## TODO

- Access アプリケーション、ポリシー、サービストークン、D1 データベースを Terraform で作成します。
- `apps/web/wrangler.jsonc` の `database_id` は仮の値です。作成した D1 の ID に置き換えます。
- 本番の Worker に上の変数を設定します。
- MoneyForward など実際の取得元を `Source` として実装します。
