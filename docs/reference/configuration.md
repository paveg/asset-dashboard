# 設定値

Worker、crawler、OpenTofu が読む設定値の一覧です。

## Worker (`apps/web`)

ローカルでは `apps/web/.dev.vars` から読みます。ひな形は `apps/web/.dev.vars.example` です。
Cloudflare では、`apps/web/scripts/deploy.sh` が OpenTofu の出力から最初の 3 つを設定します。

| 変数                             | 内容                                                                  |
| -------------------------------- | --------------------------------------------------------------------- |
| `ACCESS_TEAM_DOMAIN`             | Access のチームドメイン。例: `https://your-team.cloudflareaccess.com` |
| `ACCESS_AUD`                     | Access アプリケーションの AUD タグ                                    |
| `INGEST_SERVICE_TOKEN_CLIENT_ID` | `POST /api/ingest` を許可するサービストークンの Client ID             |
| `ACCESS_DEV_BYPASS`              | ローカル専用。`true` のときだけ有効                                   |

`ACCESS_DEV_BYPASS=true` のときは、`localhost` と `127.0.0.1` へのリクエストに限って JWT を検証しません。
`X-Dev-Identity: service` ヘッダーがあるリクエストは ingest 用のサービストークン、それ以外はユーザー `dev@localhost` として扱います。
ほかのホスト名へのリクエストは、この値に関係なく JWT が必要です。
`deploy.sh` はこの変数を設定しないので、デプロイした Worker では常に無効です。

## crawler

crawler (`apps/crawler`、`apps/crawler/.env` があれば読み込みます):

| 変数                      | 内容                                                          |
| ------------------------- | ------------------------------------------------------------- |
| `MONEY_DAEMON_URL`        | Worker の URL                                                 |
| `CF_ACCESS_CLIENT_ID`     | Access サービストークンの Client ID。ローカル以外では必須     |
| `CF_ACCESS_CLIENT_SECRET` | Access サービストークンの Client Secret。ローカル以外では必須 |

## OpenTofu の入力 (`infra/variables.tf`)

`infra/terraform.tfvars` に書く値です。ひな形は `infra/terraform.tfvars.example` です。

| 変数                | 内容                                                         |
| ------------------- | ------------------------------------------------------------ |
| `account_id`        | Cloudflare のアカウント ID                                   |
| `workers_subdomain` | `<Worker 名>.<サブドメイン>.workers.dev` の `<サブドメイン>` |
| `allowed_emails`    | ログインを許可する Google アカウント。1 件以上必要です。     |

次の 4 つは秘密の値なので tfvars には書きません。`op run --env-file=infra/op.env` が 1Password から渡します。

| 変数                   | 内容                                                |
| ---------------------- | --------------------------------------------------- |
| `state_passphrase`     | state と plan を暗号化するパスフレーズ。16 文字以上 |
| `cloudflare_api_token` | Cloudflare の API トークン                          |
| `google_client_id`     | Google の OAuth クライアント ID                     |
| `google_client_secret` | Google の OAuth クライアント シークレット           |

## OpenTofu の出力 (`infra/outputs.tf`)

| 出力                          | 使う場所                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------ |
| `worker_url`                  | crawler の `MONEY_DAEMON_URL`                                                  |
| `d1_database_id`              | デプロイ時の `DB` バインディングの `database_id`                               |
| `access_team_domain`          | Worker の `ACCESS_TEAM_DOMAIN`                                                 |
| `access_application_aud`      | Worker の `ACCESS_AUD`                                                         |
| `service_token_client_id`     | Worker の `INGEST_SERVICE_TOKEN_CLIENT_ID` と crawler の `CF_ACCESS_CLIENT_ID` |
| `service_token_client_secret` | crawler の `CF_ACCESS_CLIENT_SECRET`。1Password にだけ保存します。             |
