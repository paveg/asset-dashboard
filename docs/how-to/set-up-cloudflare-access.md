# Cloudflare Access を準備する

`tofu apply` の前に、管理画面と 1Password で手作業する準備の手順です。
Access のアプリケーション、ポリシー、ログイン方法、サービストークン、D1 は `infra/` の OpenTofu が作るので、ここでは作りません。
OpenTofu が作るものの一覧は [Cloudflare のリソース](../reference/cloudflare-resources.md)にあります。

## 管理画面で作ってはいけないもの

次のものを管理画面で先に作ると、同じ名前のリソースがぶつかって `tofu apply` が失敗するか、OpenTofu が管理しないアプリケーションが残ります。

- Access のアプリケーション、ポリシー、ログイン方法の Google、サービストークン
- D1 データベース
- Worker の設定画面にある **Enable Cloudflare Access** ボタンで作るアプリケーション

## 1. Zero Trust を有効にする

1. Cloudflare ダッシュボードの左メニューから **Zero Trust** を開きます。
2. チーム名を入力します。ログイン画面のドメインは `https://<チーム名>.cloudflareaccess.com` になります。
3. プランは **Free** を選びます。50 ユーザーまで無料です。

チーム名は手順 3 で Google の OAuth クライアントのリダイレクト URI に入ります。
後から変えると OAuth クライアントも直すことになるので、ここで決めておきます。

## 2. アカウント ID と workers.dev のサブドメインを控える

| 値                         | 確かめる場所                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| アカウント ID              | **Account Home** で対象のアカウントを開いたときの、右側の **Account ID**                                  |
| workers.dev のサブドメイン | **Workers & Pages** の右側にある `<サブドメイン>.workers.dev` の `<サブドメイン>`。なければここで決めます |

Worker の URL は `https://asset-dashboard.<サブドメイン>.workers.dev` になります。

## 3. Google の OAuth クライアントを作る

[Google Cloud Console](https://console.cloud.google.com/) で操作します。

1. プロジェクトを作るか、既存のものを選びます。
2. **APIs & Services → OAuth consent screen** を開きます。
   - User Type は **External** にします。
   - 公開ステータスは **Testing** のままにし、ログインする Google アカウントを **Test users** に追加します。
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID** を開き、次の値で作ります。

   | 項目                          | 値                                                                |
   | ----------------------------- | ----------------------------------------------------------------- |
   | Application type              | Web application                                                   |
   | Authorized JavaScript origins | `https://<チーム名>.cloudflareaccess.com`                         |
   | Authorized redirect URIs      | `https://<チーム名>.cloudflareaccess.com/cdn-cgi/access/callback` |

4. 表示された **Client ID** と **Client secret** を、手順 5 で 1Password に入れます。

## 4. Cloudflare の API トークンを作る

**My Profile → API Tokens → Create Token → Create Custom Token** で、次の権限を付けて作ります。

| 種類    | 権限                       | アクセス |
| ------- | -------------------------- | -------- |
| Account | D1                         | Edit     |
| Account | Access: Apps               | Edit     |
| Account | Access: Policies           | Edit     |
| Account | Access: Identity Providers | Edit     |
| Account | Access: Service Tokens     | Edit     |
| Account | Access: Organizations      | Read     |
| Account | Account API Tokens         | Edit     |

- **Account Resources** は対象のアカウントだけにします。
- `Account API Tokens` は、GitHub Actions がデプロイに使う API トークンを OpenTofu が作るための権限です。
- **Zone Resources** は設定しません。`workers.dev` を使うので、ゾーンと DNS の権限は要りません。
- 一覧に出てこない権限があれば、`Access: Apps and Policies` の Edit と `Access: Organizations, Identity Providers, and Groups` の Edit で代わりにします。

## 5. 1Password に保存する

1. 専用の保管庫 `asset-dashboard` を作ります。

   ```sh
   op vault create asset-dashboard
   ```

   最初からある `Personal` などの保管庫には、サービスアカウントの権限を付けられません。
   launchd で動かす crawler から読めるように、専用の保管庫にします。

2. 保管庫に項目 `asset-dashboard` を作り、次のフィールドを入れます。

   | フィールド              | 値                                                                             |
   | ----------------------- | ------------------------------------------------------------------------------ |
   | `tofu-state-passphrase` | state を暗号化するパスフレーズ。16 文字以上。なくすと state を復号できません。 |
   | `cloudflare-api-token`  | 手順 4 の API トークン                                                         |
   | `google-client-id`      | 手順 3 の Client ID                                                            |
   | `google-client-secret`  | 手順 3 の Client secret                                                        |

保管庫か項目の名前を変えたときは、`infra/op.env` の参照先も書き換えます。

## 6. tfvars を作る

```sh
cp infra/terraform.tfvars.example infra/terraform.tfvars
```

`infra/terraform.tfvars` に次の値を書きます。このファイルは Git に入りません。

- `account_id` と `workers_subdomain` には、手順 2 で控えた値
- `allowed_emails` には、ログインを許可する Google アカウント

## 次の手順

[Cloudflare にデプロイする](deploy.md)に進みます。
