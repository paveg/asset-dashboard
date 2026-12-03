# MoneyForward ME から取得する

crawler で MoneyForward ME の口座、入出金、残高を読み、デプロイした Worker に送る手順です。
初回の取り込みと、launchd での定期実行までを扱います。
どのページから何を読むかは [MoneyForward ME から読むもの](../reference/moneyforward.md)にあります。

認証情報は `apps/crawler/op-refs` に書いた 1Password の参照を、`op run` が実行時に解決します。
リポジトリにもログにも値は残りません。

## 始める前に

1. [Cloudflare にデプロイする](deploy.md)の手順を済ませます。サービストークンの Client ID と Client Secret を 1Password に書き込む手順も含みます。
2. `apps/crawler/op-refs` の `ASSET_DASHBOARD_URL` が Worker の URL と同じか確かめます。違えば書き換えます。

   ```sh
   op run --env-file=infra/op.env -- tofu -chdir=infra output -raw worker_url
   ```

## 1Password に MoneyForward の項目を作る

1. 保管庫 `asset-dashboard` にログイン項目 `moneyforward` を作ります。パスワードはシェルの履歴に残らないよう `read` で入力します。

   ```sh
   op item create --vault asset-dashboard --category login --title moneyforward --url https://moneyforward.com "username=<メールアドレス>"
   read -rs "MF_PASSWORD?MoneyForward のパスワード: " && op item edit moneyforward --vault asset-dashboard "password=$MF_PASSWORD"; unset MF_PASSWORD
   ```

2. MoneyForward の二段階認証の設定で表示される QR コードを、1Password アプリでこの項目の「ワンタイムパスワード」として読み取ります。
   フィールド名は `one-time password` にします。日本語の画面では「ワンタイムパスワード」という名前になることがあるので、そのときは名前を変えます。

3. 6 桁のコードが出れば設定できています。

   ```sh
   op read "op://asset-dashboard/moneyforward/one-time password?attribute=otp"
   ```

## 初めて実行する

コマンドはリポジトリのルートで実行します。

1. 依存パッケージと Playwright の Chromium を入れます。

   ```sh
   pnpm install
   pnpm --filter @asset-dashboard/crawler exec playwright install chromium
   ```

2. `--dry-run` で確かめます。件数と日付の範囲だけを表示し、金額や名前は出さず、Worker にも送りません。`--headed` を付けるとブラウザの画面が見えます。

   ```sh
   op run --env-file=apps/crawler/op-refs -- node apps/crawler/src/run.ts --source moneyforward --dry-run --headed
   ```

3. 件数と日付が正しければ Worker に送ります。初回は `--months 12` で 1 年分の入出金を読みます。資産推移は `--months` に関係なく、毎回すべての期間を読みます。負債はその時点の一覧だけを読み、実行した日の分として保存します。

   ```sh
   op run --env-file=apps/crawler/op-refs -- node apps/crawler/src/run.ts --source moneyforward --months 12
   ```

`op run` はワンタイムパスワードを起動時に一度だけ読みます。
ログインに手間取ってコードが切り替わると MoneyForward が受け付けないので、そのときはもう一度実行します。
ログインした状態は保存するので、次からはしばらくコードを使いません。

## 毎日 00:30、07:00、12:30、18:30 に実行する

MoneyForward ME は毎晩 1:00 から 6:00 (日本時間) まで使えません。
その間もダッシュボードで直前の内容を見られるよう、使えなくなる前の 00:30 に最後の取得をします。
朝は余裕を見て 07:00 から再開します。
時刻は Mac の時刻で、Mac は日本時間に設定してある前提です。

1. launchd から `op run` を使うため、保管庫 `asset-dashboard` を読めるサービスアカウントを作ります。トークンは作ったときに一度だけ表示されます。

   ```sh
   op service-account create asset-dashboard-crawler --vault asset-dashboard:read_items
   ```

2. トークンをログインキーチェーンに入れます。`security` がトークンの入力を求めるので、手順 1 のトークンを貼り付けます。

   ```sh
   security add-generic-password -U -a "$USER" -s asset-dashboard-op-service-account -T /usr/bin/security -w
   ```

3. LaunchAgent を入れ、一度すぐに動かしてログを見ます。`install.sh` は何度実行してもエージェントを 1 つに保ちます。

   ```sh
   apps/crawler/launchd/install.sh
   launchctl kickstart -k "gui/$(id -u)/com.asset-dashboard.crawler"
   tail -f ~/Library/Logs/asset-dashboard/crawler.log
   ```

`install.sh` は、そのとき見つかった `node` と `op` の場所を PATH として plist に書きます。
Node.js を入れ替えたら、もう一度実行します。
Mac が眠っていて実行できなかった分は、起きたときに 1 回だけ実行します。
起きたのが 1:00 から 6:00 (日本時間) の間なら、MoneyForward には接続せず、ログに `skipped: moneyforward downtime` と 1 行書いて正常に終わります。
この判定は Mac のタイムゾーンによらず日本時間で行います。

実行時刻は `install.sh` が plist に書きます。
以前の 06:30 と 15:30 のまま入れてある場合や時刻を変えた場合は、`install.sh` をもう一度実行します。実行するまで launchd は古い時刻で動きます。

## 定期実行を外す

```sh
apps/crawler/launchd/uninstall.sh
```

ログ (`~/Library/Logs/asset-dashboard/crawler.log`) と保存したログイン状態は消えずに残ります。
