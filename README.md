# asset-dashboard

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

## ドキュメント

- [ローカルで動かす](docs/how-to/run-locally.md)
- [Cloudflare Access の準備](docs/how-to/set-up-cloudflare-access.md)
- [Cloudflare にデプロイする](docs/how-to/deploy.md)
- [API](docs/reference/api.md)
- [残高予測の決まり](docs/reference/cash-forecast.md)
- [データモデル](docs/reference/data-model.md)
- [環境変数](docs/reference/configuration.md)

## TODO

- MoneyForward など実際の取得元を `Source` として実装します。
