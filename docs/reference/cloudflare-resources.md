# Cloudflare のリソース

`infra/main.tf` の OpenTofu が作るリソースと、`tofu apply` のあとに Zero Trust の管理画面で見える値です。
名前の `asset-dashboard` は、`apps/web/wrangler.jsonc` の `name` から取ります。

## ログイン方法 (Login method)

| 項目 | 値       |
| ---- | -------- |
| 種類 | Google   |
| 名前 | `Google` |
| PKCE | 有効     |

## Access アプリケーション

| 項目            | 値                                                                    |
| --------------- | --------------------------------------------------------------------- |
| 種類            | **Self-hosted** (管理画面では Self-hosted and private と表示されます) |
| 名前            | `asset-dashboard`                                                     |
| Public hostname | `asset-dashboard.<サブドメイン>.workers.dev`                          |
| Login methods   | Google だけ                                                           |
| Instant Auth    | 有効。ログイン方法を選ぶ画面を出さずに Google に移ります              |

Access は、このホスト名へのリクエストをすべて Worker より前で検証します。

## ポリシー

上から順に評価します。

| 順  | 名前                             | Action       | 条件                                                                             |
| --- | -------------------------------- | ------------ | -------------------------------------------------------------------------------- |
| 1   | `asset-dashboard crawler`        | Service Auth | Include: Service Token `asset-dashboard crawler`                                 |
| 2   | `asset-dashboard allowed emails` | Allow        | Include: Emails (`allowed_emails` の各アドレス)、Require: Login Methods `Google` |

## サービストークン

| 項目     | 値                                                                                      |
| -------- | --------------------------------------------------------------------------------------- |
| 名前     | `asset-dashboard crawler`                                                               |
| 有効期限 | 1 年                                                                                    |
| 使う場所 | Mac の crawler が `CF-Access-Client-Id` と `CF-Access-Client-Secret` ヘッダーで送ります |

## デプロイ用の API トークン

GitHub Actions の `deploy` ジョブが `wrangler` に渡すトークンです。
アカウントが持つトークン (account owned token) なので、作ったユーザーのトークンとは別に残ります。

| 項目     | 値                                                           |
| -------- | ------------------------------------------------------------ |
| 名前     | `asset-dashboard deploy`                                     |
| 権限     | `Workers Scripts Write` と `D1 Write`。対象のアカウントだけ  |
| 有効期限 | なし                                                         |
| 使う場所 | GitHub の environment `production` の `CLOUDFLARE_API_TOKEN` |

## D1

| 項目       | 値                                                      |
| ---------- | ------------------------------------------------------- |
| 名前       | `asset-dashboard`                                       |
| 削除の保護 | 有効 (`prevent_destroy`)。OpenTofu からは削除できません |

## state

- state はローカルの `infra/terraform.tfstate` に置きます。
- state と plan は、パスフレーズから作った鍵で暗号化します。暗号化は必須 (`enforced = true`) です。
- state と `infra/terraform.tfvars` は Git に入りません。
