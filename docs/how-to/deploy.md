# Cloudflare にデプロイする

`infra/` の OpenTofu が D1 データベース、Google ログインの Access アプリケーション、crawler 用のサービストークンを作ります。
Worker は `https://asset-dashboard.<サブドメイン>.workers.dev` で動きます。Access はこのホスト名へのリクエストをすべて Worker の前で検証します。
state はローカルの `infra/terraform.tfstate` に置き、パスフレーズから作った鍵で暗号化します。state と `infra/terraform.tfvars` は Git に入りません。

### 事前に用意するもの

画面ごとの操作と、OpenTofu が作るアプリケーションの種類やポリシーの中身は [Cloudflare Access の準備](set-up-cloudflare-access.md) にまとめています。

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

適用したら、crawler 用の Client Secret を 1Password の項目に直接書き込みます。値は画面にもクリップボードにも出しません。

```sh
op item edit asset-dashboard --vault asset-dashboard "crawler-client-secret[password]=$(op run --env-file=infra/op.env -- tofu -chdir=infra output -raw service_token_client_secret)"
```

crawler の `MONEY_DAEMON_URL` は出力の `worker_url`、`CF_ACCESS_CLIENT_ID` は `service_token_client_id` です。
`CF_ACCESS_CLIENT_SECRET` には `op://asset-dashboard/asset-dashboard/crawler-client-secret` を指定し、crawler を `op run` の下で実行します。
サービストークンの有効期限は 1 年です。

### Worker をデプロイする

```sh
op run --env-file=infra/op.env -- apps/web/scripts/deploy.sh
```

`deploy.sh` は `tofu output` から D1 の ID と Worker の 3 つの変数を読み、一時ファイル `apps/web/wrangler.deploy.json` を作ります。
続けて SPA をビルドし、`wrangler d1 migrations apply --remote` と `wrangler deploy` をこのファイルで実行します。終わると一時ファイルを消します。
`wrangler deploy` は渡した設定にない変数を Worker から消すので、3 つの変数は毎回まとめて渡します。ダッシュボードで変数を足しても次のデプロイで消えます。
`wrangler.jsonc` の `database_id` はローカル用の仮の値のままにします。Worker 名と D1 の名前は、OpenTofu が `wrangler.jsonc` から読みます。
