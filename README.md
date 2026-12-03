# asset-dashboard

家計の口座残高、カードの引き落とし、投資の評価額をまとめて見る個人用のダッシュボードです。
銀行ごとの残高がカードの引き落としに足りるかを予測し、足りない銀行にはどこからいくら移すかを提案します。
設計は [hiroppy/mf-dashboard](https://github.com/hiroppy/mf-dashboard) を参考にしています。
MoneyForward ME のログイン手順とページの読み方は mf-dashboard (MIT License) から移植しました。[NOTICE](NOTICE) を参照してください。

## 構成

crawler がデータを取得して Worker に送り、Worker が Cloudflare D1 に保存します。
ブラウザは同じ Worker から SPA と API を受け取ります。
Worker の前には Cloudflare Access があり、ブラウザは Google でログインし、crawler はサービストークンで通ります。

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

| パス           | 中身                                                                                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/db`  | Drizzle のスキーマとマイグレーション、`ScrapeResult` の型と valibot のパーサー。`queries/` は読み取り、`repositories/` は書き込み、`domain/` は DB を使わない計算 (残高予測と日付) です。 |
| `apps/web`     | Cloudflare Worker と SPA。すべてのリクエストで Access の JWT を検証します。                                                                                                               |
| `apps/crawler` | `Source` からデータを取得し、`/api/ingest` に送ります。D1 には直接触れません。                                                                                                            |

## ローカルで試す

Node.js 26 以上と pnpm 12 が必要です。

```sh
pnpm install
cp apps/web/.dev.vars.example apps/web/.dev.vars
# apps/web/.dev.vars の ACCESS_DEV_BYPASS=true の行のコメントを外す
pnpm --filter @asset-dashboard/web db:migrate
pnpm --filter @asset-dashboard/web build
pnpm --filter @asset-dashboard/web dev:worker
```

別のターミナルで fixture データと予測の設定を入れ、http://localhost:8787 を開きます。

```sh
ASSET_DASHBOARD_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler start --source fixture
ASSET_DASHBOARD_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler seed:dev-config
```

各手順の説明と、SPA の編集やテストの方法は[ローカルで動かす](docs/how-to/run-locally.md)にあります。

## ドキュメント

### 手順

- [ローカルで動かす](docs/how-to/run-locally.md)
- [Cloudflare Access を準備する](docs/how-to/set-up-cloudflare-access.md)
- [Cloudflare にデプロイする](docs/how-to/deploy.md)
- [MoneyForward ME から取得する](docs/how-to/run-crawler.md)
- [ミューテーションテストを回す](docs/how-to/mutation-testing.md)

### リファレンス

- [API リファレンス](docs/reference/api.md)
- [残高予測の決まり](docs/reference/cash-forecast.md)
- [データモデル](docs/reference/data-model.md)
- [設定値](docs/reference/configuration.md)
- [Cloudflare のリソース](docs/reference/cloudflare-resources.md)
- [MoneyForward ME から読むもの](docs/reference/moneyforward.md)

### 背景

- [設計の背景](docs/explanation/design.md)では、D1 を使う理由、テーブルごとに書き込む経路を 1 つにする理由、crawler にサービストークンを使う理由、予測をスナップショットの日付から始める理由、MoneyForward の認証情報を `op run` で渡す理由を説明しています。
