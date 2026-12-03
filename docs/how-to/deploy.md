# Cloudflare にデプロイする

OpenTofu で Cloudflare のリソースを作り、Worker を `https://asset-dashboard.<サブドメイン>.workers.dev` にデプロイする手順です。
OpenTofu が作るものは [Cloudflare のリソース](../reference/cloudflare-resources.md)にあります。

最初に一度だけ OpenTofu を適用し、デプロイに使う値を GitHub に書き込みます。
そのあとは `main` にマージするたびに GitHub Actions がデプロイします。

## 始める前に

1. [Cloudflare Access を準備する](set-up-cloudflare-access.md)の手順を済ませます。
   すでに API トークンを作ってある場合は、`Account API Tokens` の Edit をそのトークンに足します。デプロイ用のトークンを OpenTofu が作るのに使います。
2. OpenTofu を入れます。バージョンはリポジトリの `mise.toml` で 1.13.10 に固定していて、CI も同じバージョンです。初回だけ次を実行します。

   ```sh
   mise trust && mise install
   ```

3. GitHub CLI (`gh`) でこのリポジトリの管理者としてログインしておきます。手順 5 で environment と secret を書き込みます。

## OpenTofu を適用する

`tofu init` も state のパスフレーズを読むので、どのコマンドも `op run` の下で実行します。

1. 初期化します。

   ```sh
   op run --env-file=infra/op.env -- tofu -chdir=infra init
   ```

2. 作られるものが [Cloudflare のリソース](../reference/cloudflare-resources.md)の一覧と合っているか、plan で確かめます。

   ```sh
   op run --env-file=infra/op.env -- tofu -chdir=infra plan
   ```

3. 適用します。

   ```sh
   op run --env-file=infra/op.env -- tofu -chdir=infra apply
   ```

4. crawler 用のサービストークンの Client ID と Client Secret を 1Password の項目に書き込みます。値は画面にもクリップボードにも出ません。

   ```sh
   op item edit asset-dashboard --vault asset-dashboard "crawler-client-id[text]=$(op run --env-file=infra/op.env -- tofu -chdir=infra output -raw service_token_client_id)"
   op item edit asset-dashboard --vault asset-dashboard "crawler-client-secret[password]=$(op run --env-file=infra/op.env -- tofu -chdir=infra output -raw service_token_client_secret)"
   ```

   crawler の `apps/crawler/op-refs` がこの 2 つのフィールドを参照します。
   サービストークンの有効期限は 1 年です。

5. デプロイに使う値を GitHub の environment `production` に書き込みます。

   ```sh
   op run --env-file=infra/op.env -- infra/scripts/sync-github-deploy.sh
   ```

   environment がなければ作り、`main` ブランチのワークフローだけが使えるようにします。
   書き込む secret と変数は [設定値](../reference/configuration.md#github-actions-の-environment-production)にあります。
   値は画面に出ず、コマンドの引数にも入りません。

`tofu apply` で出力が変わったときは、手順 5 をもう一度実行します。
サービストークンを作り直したときも同じです。

## main にマージするとデプロイされる

`main` に push されると、CI の `check` と `e2e` が通ったあとに `deploy` ジョブが動きます。
`deploy` ジョブは environment `production` の値を使って `apps/web/scripts/deploy.sh` を実行します。

- pull request と fork では動きません。
- デプロイは 1 つずつ順に動きます。前のデプロイを途中で止めることはありません。
- 失敗したときは、Actions の画面から `deploy` ジョブを再実行するか、次の手でデプロイする手順を使います。

## 手でデプロイする

GitHub Actions が使えないときの手順です。

1. wrangler にログインします。手でデプロイするときはこのログインを使い、デプロイ用の API トークンは使いません。

   ```sh
   pnpm --filter @asset-dashboard/web exec wrangler login
   ```

2. デプロイします。

   ```sh
   op run --env-file=infra/op.env -- apps/web/scripts/deploy.sh
   ```

## deploy.sh の動き

1. D1 の ID と Worker の変数 3 つ (`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`、`INGEST_SERVICE_TOKEN_CLIENT_ID`) を読み、一時ファイル `apps/web/wrangler.deploy.json` を作ります。
   - 環境変数 `D1_DATABASE_ID`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`、`INGEST_SERVICE_TOKEN_CLIENT_ID` がすべてあれば、それを使います。GitHub Actions はこちらです。
   - どれもなければ `tofu output` から読みます。手でデプロイするときはこちらです。
   - 一部だけあるときは、足りない変数の名前を出して止まります。
2. SPA をビルドします。
3. 一時ファイルを使って `wrangler d1 migrations apply --remote` と `wrangler deploy` を実行します。マイグレーションはデプロイより先です。
4. 終わると一時ファイルを消します。

`apps/web/scripts/deploy.test.sh` が、偽の `tofu` と `pnpm` を使って生成される設定を確かめます。`pnpm test` で動きます。

デプロイのたびに次の点に気をつけます。

- Worker の変数はダッシュボードで足しません。`wrangler deploy` は渡した設定にない変数を消すので、次のデプロイで消えます。
- `apps/web/wrangler.jsonc` の `database_id` は、ローカル用の仮の値のまま変えません。本番の ID は `deploy.sh` が差し込みます。Worker 名と D1 の名前は、OpenTofu もこのファイルから読みます。

## デプロイ用の API トークンを作り直す

トークンが漏れたかもしれないときは、作り直して GitHub に書き込みます。古いトークンは `tofu apply` が消します。

```sh
op run --env-file=infra/op.env -- tofu -chdir=infra apply -replace=cloudflare_account_token.deploy
op run --env-file=infra/op.env -- infra/scripts/sync-github-deploy.sh
```
