# Cloudflare Access の準備

ダッシュボードは Cloudflare Access の後ろで動きます。管理画面で手作業するのは土台の準備だけです。Access のアプリケーション、ポリシー、IdP、サービストークン、D1 は `infra/` の OpenTofu が作ります。

## 手作業でやること

上から順に進めます。

### 1. Zero Trust を有効にする

1. Cloudflare ダッシュボードの左メニューから **Zero Trust** を開きます。
2. チーム名を入力します。ログイン画面のドメインは `https://<チーム名>.cloudflareaccess.com` になります。
3. プランは **Free** を選びます。50 ユーザーまで無料です。

チーム名は Google の OAuth クライアントのリダイレクト URI に入ります。後から変えると OAuth クライアントも直す必要があるので、ここで決めきります。

### 2. アカウント ID と workers.dev のサブドメインを控える

| 値                         | 場所                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| アカウント ID              | ダッシュボードの **Account Home** で対象アカウントを開き、右側の **Account ID** をコピーします                                   |
| workers.dev のサブドメイン | **Workers & Pages** の右側に表示される `<サブドメイン>.workers.dev` の `<サブドメイン>` の部分です。まだ無い場合はここで決めます |

Worker の URL は `https://asset-dashboard.<サブドメイン>.workers.dev` になります。

### 3. Google の OAuth クライアントを作る

[Google Cloud Console](https://console.cloud.google.com/) で設定します。

1. プロジェクトを作るか選びます。
2. **APIs & Services → OAuth consent screen** を開きます。
   - User Type は **External** にします。
   - 公開ステータスは **Testing** のままにし、ログインする Google アカウントを **Test users** に追加します。
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID** を開きます。

   | 項目                          | 値                                                                |
   | ----------------------------- | ----------------------------------------------------------------- |
   | Application type              | Web application                                                   |
   | Authorized JavaScript origins | `https://<チーム名>.cloudflareaccess.com`                         |
   | Authorized redirect URIs      | `https://<チーム名>.cloudflareaccess.com/cdn-cgi/access/callback` |

4. 表示された **Client ID** と **Client secret** を手順 5 で 1Password に保存します。

### 4. Cloudflare の API トークンを作る

**My Profile → API Tokens → Create Token → Create Custom Token** で作ります。

- **Account Resources** は対象のアカウントだけにします。
- **Zone Resources** は不要です。`workers.dev` を使うので、ゾーンと DNS の権限は要りません。

| 種類    | 権限                       | アクセス |
| ------- | -------------------------- | -------- |
| Account | D1                         | Edit     |
| Account | Access: Apps               | Edit     |
| Account | Access: Policies           | Edit     |
| Account | Access: Identity Providers | Edit     |
| Account | Access: Service Tokens     | Edit     |
| Account | Access: Organizations      | Read     |

選べない権限があれば、`Access: Apps and Policies` の Edit と `Access: Organizations, Identity Providers, and Groups` の Edit で代えます。

### 5. 1Password に保存する

専用の保管庫 `asset-dashboard` を作り（`op vault create asset-dashboard`）、項目 `asset-dashboard` を作ります。最初からある `Personal` などの保管庫にはサービスアカウントの権限を付けられないので、launchd で crawler を動かすときに読めるよう専用にします。保管庫か項目の名前を変えるときは `infra/op.env` も書き換えます。

| フィールド              | 値                                                                           |
| ----------------------- | ---------------------------------------------------------------------------- |
| `tofu-state-passphrase` | state を暗号化するパスフレーズ。16 文字以上。なくすと state を復号できません |
| `cloudflare-api-token`  | 手順 4 の API トークン                                                       |
| `google-client-id`      | 手順 3 の Client ID                                                          |
| `google-client-secret`  | 手順 3 の Client secret                                                      |

### 6. tfvars を作る

```sh
cp infra/terraform.tfvars.example infra/terraform.tfvars
```

`account_id` と `workers_subdomain` に手順 2 の値を、`allowed_emails` にログインを許可する Google アカウントを書きます。このファイルは Git に入りません。

## 管理画面で作らないもの

次のものは OpenTofu が作ります。管理画面で先に作ると、同じ名前のリソースが重なって `tofu apply` が失敗するか、OpenTofu の管理外のアプリケーションが残ります。

- Access のアプリケーション、ポリシー、Login methods の Google、サービストークン
- D1 データベース
- Worker の設定画面にある **Enable Cloudflare Access** のボタン。押すと OpenTofu とは別のアプリケーションができます

## OpenTofu が作るもの

`tofu apply` のあと、Zero Trust の管理画面では次のように見えます。

### Login method

| 項目 | 値       |
| ---- | -------- |
| 種類 | Google   |
| 名前 | `Google` |
| PKCE | 有効     |

### Access アプリケーション

| 項目            | 値                                                          |
| --------------- | ----------------------------------------------------------- |
| 種類            | **Self-hosted**（管理画面の表記は Self-hosted and private） |
| 名前            | `asset-dashboard`                                           |
| Public hostname | `asset-dashboard.<サブドメイン>.workers.dev`                |
| Login methods   | Google のみ                                                 |
| Instant Auth    | 有効。ログイン方法の選択画面を出さずに Google へ移ります    |

### ポリシー

上から順に評価されます。

| 順  | 名前                             | Action       | 条件                                                                              |
| --- | -------------------------------- | ------------ | --------------------------------------------------------------------------------- |
| 1   | `asset-dashboard crawler`        | Service Auth | Include: Service Token `asset-dashboard crawler`                                  |
| 2   | `asset-dashboard allowed emails` | Allow        | Include: Emails（`allowed_emails` の各アドレス）、Require: Login Methods `Google` |

### サービストークン

| 項目     | 値                                                                                      |
| -------- | --------------------------------------------------------------------------------------- |
| 名前     | `asset-dashboard crawler`                                                               |
| 有効期限 | 1 年                                                                                    |
| 使う場所 | Mac の crawler が `CF-Access-Client-Id` と `CF-Access-Client-Secret` ヘッダーで送ります |

### D1

| 項目       | 値                                  |
| ---------- | ----------------------------------- |
| 名前       | `asset-dashboard`                   |
| 削除の保護 | 有効。OpenTofu から誤って消せません |

## 次の手順

準備ができたら、[Cloudflare にデプロイする](deploy.md) の「OpenTofu を適用する」に進みます。`tofu apply` の前に `tofu plan` で、上の一覧どおりのものが作られることを確かめます。
