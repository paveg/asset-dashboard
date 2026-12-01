# ローカルで動かす

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

テストは `@cloudflare/vitest-plugin` を使い、workerd 上の D1 に対して実行します。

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

4. 別のターミナルで crawler を実行します。fixture は 2026-12-01 (JST) に取得した想定のデータです。2025-12 から 2026-11 の月末残高と保有銘柄、12 月のカード引き落としを送ります。

   ```sh
   MONEY_DAEMON_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler start
   ```

5. fixture に合わせた設定を書き込みます。カードの引き落とし口座、毎月と 1 回だけの入出金、最低残高を設定ルート経由で書きます。何度実行しても入出金は重複しません。

   ```sh
   MONEY_DAEMON_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler seed:dev-config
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
