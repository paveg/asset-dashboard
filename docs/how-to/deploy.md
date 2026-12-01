# Cloudflare にデプロイする

OpenTofu で Cloudflare のリソースを作り、Worker を `https://asset-dashboard.<サブドメイン>.workers.dev` にデプロイする手順です。
OpenTofu が作るものは [Cloudflare のリソース](../reference/cloudflare-resources.md)にあります。

## 始める前に

1. [Cloudflare Access を準備する](set-up-cloudflare-access.md)の手順を済ませます。
2. OpenTofu を入れます。バージョンはリポジトリの `mise.toml` で 1.13.10 に固定していて、CI も同じバージョンです。初回だけ次を実行します。

   ```sh
   mise trust && mise install
   ```

3. wrangler にログインします。デプロイはこのログインを使い、API トークンは使いません。

   ```sh
   pnpm --filter @asset-dashboard/web exec wrangler login
   ```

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

## Worker をデプロイする

```sh
op run --env-file=infra/op.env -- apps/web/scripts/deploy.sh
```

`deploy.sh` は次の順に動きます。

1. `tofu output` から D1 の ID と Worker の変数 3 つ (`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`、`INGEST_SERVICE_TOKEN_CLIENT_ID`) を読み、一時ファイル `apps/web/wrangler.deploy.json` を作ります。
2. SPA をビルドします。
3. 一時ファイルを使って `wrangler d1 migrations apply --remote` と `wrangler deploy` を実行します。
4. 終わると一時ファイルを消します。

デプロイのたびに次の点に気をつけます。

- Worker の変数はダッシュボードで足しません。`wrangler deploy` は渡した設定にない変数を消すので、次のデプロイで消えます。
- `apps/web/wrangler.jsonc` の `database_id` は、ローカル用の仮の値のまま変えません。本番の ID は `deploy.sh` が差し込みます。Worker 名と D1 の名前は、OpenTofu もこのファイルから読みます。
