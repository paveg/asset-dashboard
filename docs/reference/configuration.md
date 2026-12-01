# 環境変数

Worker (`apps/web`):

| 変数                             | 内容                                                                  |
| -------------------------------- | --------------------------------------------------------------------- |
| `ACCESS_TEAM_DOMAIN`             | Access のチームドメイン。例: `https://your-team.cloudflareaccess.com` |
| `ACCESS_AUD`                     | Access アプリケーションの AUD タグ                                    |
| `INGEST_SERVICE_TOKEN_CLIENT_ID` | ingest を許可するサービストークンの Client ID                         |
| `ACCESS_DEV_BYPASS`              | ローカル専用。`true` のときだけ有効                                   |

crawler (`apps/crawler`、`apps/crawler/.env` があれば読み込みます):

| 変数                      | 内容                                                          |
| ------------------------- | ------------------------------------------------------------- |
| `MONEY_DAEMON_URL`        | Worker の URL                                                 |
| `CF_ACCESS_CLIENT_ID`     | Access サービストークンの Client ID。ローカル以外では必須     |
| `CF_ACCESS_CLIENT_SECRET` | Access サービストークンの Client Secret。ローカル以外では必須 |
