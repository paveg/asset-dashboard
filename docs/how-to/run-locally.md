# ローカルで動かす

Worker と D1 を手元で起動し、crawler の fixture データで画面と API を確かめる手順です。
Cloudflare のアカウントは要りません。

Node.js 26 以上と pnpm 12 を使います。
Node.js のバージョンは `.node-version`、pnpm のバージョンは `package.json` の `packageManager` で決めています。

## Worker を起動する

1. 依存パッケージを入れます。

   ```sh
   pnpm install
   ```

2. `apps/web/.dev.vars.example` を `apps/web/.dev.vars` にコピーし、`ACCESS_DEV_BYPASS=true` の行のコメントを外します。
   これで `localhost` へのリクエストは Access の JWT なしで通ります。

3. ローカルの D1 にマイグレーションを適用します。

   ```sh
   pnpm --filter @asset-dashboard/web db:migrate
   ```

4. SPA をビルドしてから Worker を起動します。`wrangler dev` はビルド済みの `apps/web/dist` を配信します。

   ```sh
   pnpm --filter @asset-dashboard/web build
   pnpm --filter @asset-dashboard/web dev:worker
   ```

   Worker は http://localhost:8787 で動きます。

## fixture データを入れる

Worker を起動したまま、別のターミナルで実行します。

1. crawler で fixture を送ります。fixture は 2026-12-01 (JST) に取得した想定のデータで、2025-12 から 2026-11 の月末残高と保有銘柄、12 月のカード引き落としが入っています。
   crawler はこれを取引の月ごとに分け、12 回に分けて送ります。

   ```sh
   ASSET_DASHBOARD_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler start --source fixture
   ```

2. fixture に合わせた予測の設定を入れます。カードの引き落とし口座、毎月の入出金、1 回だけの入出金、最低残高を、設定ルート経由で書き込みます。何度実行しても入出金は重複しません。

   ```sh
   ASSET_DASHBOARD_URL=http://localhost:8787 pnpm --filter @asset-dashboard/crawler seed:dev-config
   ```

3. 12 月の残高予測を取得します。

   ```sh
   curl "http://localhost:8787/api/cash-forecast?from=2026-12-01&to=2026-12-31"
   ```

   サンプル銀行の残高が 12-10 に 48,200 円まで下がり、最低残高の 100,000 円を下回ります。
   `suggestions` には、サンプルネット銀行から 51,800 円を 12-09 までに移す提案が入ります。

4. ブラウザで http://localhost:8787 を開きます。

crawler はローカルの URL に送るとき `X-Dev-Identity: service` ヘッダーを付けます。
Worker はこのリクエストを ingest 用のサービストークンとして扱います。

## SPA を編集する

`dev:worker` を止めてから、`dev` で Vite と `wrangler dev` を一緒に起動します。

```sh
pnpm --filter @asset-dashboard/web dev
```

Vite の開発サーバーが表示する URL を開きます。
Vite は `/api` へのリクエストを http://localhost:8787 の `wrangler dev` に転送します。

## スキーマを変える

`packages/db/src/schema.ts` を変えたら、マイグレーションを作ってからローカルの D1 に適用します。

```sh
pnpm --filter @asset-dashboard/db generate
pnpm --filter @asset-dashboard/web db:migrate
```

## 変更を確かめる

CI と同じ検査をリポジトリのルートで実行します。

```sh
pnpm fmt:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

テストは `@cloudflare/vitest-plugin` で workerd を起動し、その中の D1 を使います。
書式のずれは `pnpm fmt` で直せます。

## crawler を MoneyForward の偽物で通しで試す

```sh
pnpm --filter ./apps/crawler exec playwright install chromium
pnpm --filter ./apps/crawler e2e
```

`apps/crawler/test/twin` の偽の MoneyForward ME をローカルで起動し、本物の crawler (`run.ts --source moneyforward`) を Chromium で走らせて、`wrangler dev` で動かした Worker の新しいローカル D1 に送ります。そのうえで `/api/cash-forecast`、`/api/balance-sheet`、`/api/summary`、`/api/assets`、`/api/holdings` などの答えを、シナリオ (`apps/crawler/test/twin/scenarios.ts`) から手で計算した値と、日を変えて読み直すたびに比べます。Chromium は localhost 以外の名前を引けないので、本物のサイトには届きません。`wrangler` も `CLOUDFLARE_CF_FETCH_ENABLED=false` と `WRANGLER_HIDE_BANNER=true` で Cloudflare と npm に問い合わせず、問い合わせた跡 (`Request.cf` の警告や `cf.json`) が残るとテストは失敗します。

偽物のページは、実際のページから作った `apps/crawler/test/fixtures/twin` のテンプレートに値を書き込んで作ります。テンプレートを作り直すときは、`MF_SAVE_HTML` で保存したページを `skeleton.ts` でデータのない骨組みにし、`minimize.ts` で行を種類ごとに 1 行へ減らします。

```sh
node apps/crawler/scripts/skeleton.ts <保存したページのディレクトリ> <骨組みの出力先>
node apps/crawler/scripts/minimize.ts <骨組みの出力先> apps/crawler/test/fixtures/twin
```

`skeleton.ts` が残す文字は、決まったラベルか、ラベルと値を決まった形で並べたもの (`合計：{{yen}}円` など) か、値と記号だけです。ラベルをつないだ文字 (「水木」など) は `{{text}}` になります。class はハッシュに見えない単語だけ、`name` はフォームの項目名の形だけを残します。

`minimize.ts` は行数、口座数、カード枚数、使っている分類と資産の種類が読めないようにします。`/bs/portfolio` の資産の表は 1 つにまとめ、class を `table-{{kind}}` にします。偽物は、シナリオが持つ資産の種類ごとにこの表を複製します。`pnpm test` は、同じ形の行や同じ文字が 2 つ以上あるテンプレートと、分類や資産の種類が文字、属性、class に残るテンプレートを失敗にします。
