# 設定値

Worker、crawler、OpenTofu が読む設定値の一覧です。

## Worker (`apps/web`)

ローカルでは `apps/web/.dev.vars` から読みます。ひな形は `apps/web/.dev.vars.example` です。
Cloudflare では、`apps/web/scripts/deploy.sh` が最初の 3 つを設定します。値は、GitHub Actions では environment `production` から、手でデプロイするときは OpenTofu の出力から読みます。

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

`pnpm --filter @asset-dashboard/crawler start` は `apps/crawler/.env` があれば読み込みます。
`--source moneyforward` で動かすときは、`op run --env-file=apps/crawler/op-refs` が 1Password の参照を解決して渡します。
`MF_` で始まる変数は `--source moneyforward` のときだけ読みます。

| 変数                      | 内容                                                                                                                                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ASSET_DASHBOARD_URL`     | Worker の URL。`--dry-run` のときは読みません。                                                                                                                                                                                                                      |
| `CF_ACCESS_CLIENT_ID`     | Access サービストークンの Client ID。ローカル以外では必須                                                                                                                                                                                                            |
| `CF_ACCESS_CLIENT_SECRET` | Access サービストークンの Client Secret。ローカル以外では必須                                                                                                                                                                                                        |
| `MF_EMAIL`                | MoneyForward ME のメールアドレス                                                                                                                                                                                                                                     |
| `MF_PASSWORD`             | MoneyForward ME のパスワード                                                                                                                                                                                                                                         |
| `MF_TOTP`                 | 6 桁のワンタイムパスワード。ログインで求められたときだけ使います。                                                                                                                                                                                                   |
| `MF_STATE_PATH`           | ログインした状態の保存先。既定は `~/Library/Application Support/asset-dashboard/moneyforward-state.json` です。                                                                                                                                                      |
| `MF_SAVE_HTML`            | 指定すると、読んだページの HTML をこのディレクトリに保存します。ページを読んだ時点で書くので、途中で失敗してもそこまでのページは残ります。ファイルは 0600 で、新しく作るディレクトリは 0700 です。中身は家計のデータそのものなので、読み取りを直すときだけ使います。 |
| `MF_ME_ORIGIN`            | テスト用。MoneyForward ME の代わりに読む偽物の origin で、`http://localhost:<port>` だけを受け付けます。`MF_ID_ORIGIN` と一緒に指定します。指定しなければ本物の `https://moneyforward.com` を読みます。                                                              |
| `MF_ID_ORIGIN`            | テスト用。MoneyForward ID の代わりの偽物の origin。指定しなければ `https://id.moneyforward.com` です。                                                                                                                                                               |

## crawler の引数 (`apps/crawler/src/run.ts`)

| 引数         | 内容                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------- |
| `--source`   | 取得元。`fixture` か `moneyforward` で、必須です。                                                 |
| `--dry-run`  | 件数と日付の範囲だけを表示し、Worker には送りません。金額や名前は表示しません。                    |
| `--months N` | MoneyForward ME の入出金 (`/cf`) を何期間分読むか。新しい期間から数えます。1 から 120 で、既定は 2 |
| `--headed`   | ブラウザの画面を表示します。                                                                       |

## crawler の定期実行 (`apps/crawler/launchd/`)

| 項目                         | 値                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| LaunchAgent のラベル         | `com.asset-dashboard.crawler`                                                                                                         |
| plist                        | `~/Library/LaunchAgents/com.asset-dashboard.crawler.plist` (`LAUNCH_AGENTS_DIR` で変更可)                                             |
| 実行する時刻                 | 毎日 06:30 と 15:30                                                                                                                   |
| ログ                         | `~/Library/Logs/asset-dashboard/crawler.log` (`LOG_DIR` で変更可)                                                                     |
| サービスアカウントのトークン | ログインキーチェーンのサービス名 `asset-dashboard-op-service-account`。環境変数 `OP_SERVICE_ACCOUNT_TOKEN` があればそちらを使います。 |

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
| `worker_url`                  | crawler の `ASSET_DASHBOARD_URL`                                               |
| `d1_database_id`              | デプロイ時の `DB` バインディングの `database_id`                               |
| `access_team_domain`          | Worker の `ACCESS_TEAM_DOMAIN`                                                 |
| `access_application_aud`      | Worker の `ACCESS_AUD`                                                         |
| `service_token_client_id`     | Worker の `INGEST_SERVICE_TOKEN_CLIENT_ID` と crawler の `CF_ACCESS_CLIENT_ID` |
| `service_token_client_secret` | crawler の `CF_ACCESS_CLIENT_SECRET`。1Password にだけ保存します。             |
| `account_id`                  | GitHub Actions の `CLOUDFLARE_ACCOUNT_ID`                                      |
| `deploy_api_token`            | GitHub Actions の `CLOUDFLARE_API_TOKEN`                                       |

## GitHub Actions の environment `production`

`main` への push で動く `deploy` ジョブが読む値です。
`infra/scripts/sync-github-deploy.sh` が OpenTofu の出力から書き込みます。
この environment は `main` ブランチのワークフローからしか使えません。

| 名前                             | 種類   | OpenTofu の出力           |
| -------------------------------- | ------ | ------------------------- |
| `CLOUDFLARE_API_TOKEN`           | secret | `deploy_api_token`        |
| `INGEST_SERVICE_TOKEN_CLIENT_ID` | secret | `service_token_client_id` |
| `CLOUDFLARE_ACCOUNT_ID`          | 変数   | `account_id`              |
| `D1_DATABASE_ID`                 | 変数   | `d1_database_id`          |
| `ACCESS_TEAM_DOMAIN`             | 変数   | `access_team_domain`      |
| `ACCESS_AUD`                     | 変数   | `access_application_aud`  |

変数はリポジトリが公開なので、Actions のログで誰でも読めます。秘密でない値だけを変数にしています。
