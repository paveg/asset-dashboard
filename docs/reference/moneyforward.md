# MoneyForward ME から読むもの

`--source moneyforward` の crawler が MoneyForward ME から読むページと、`ScrapeResult` への入れ方です。
コードは `apps/crawler/src/moneyforward/` にあります。
ログイン手順とページの読み方は [hiroppy/mf-dashboard](https://github.com/hiroppy/mf-dashboard) (MIT License) から移植しました。

## 読むページ

Playwright の Chromium で次のページを開きます。

| ページ                    | 取得するもの                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| トップページ              | 口座の一覧。分類が `銀行` なら `bank`、`カード` なら `card`、`証券` なら `securities` で、ほかは読みません。    |
| `/cf`                     | 直近 `--months` 期間 (既定は 2) の入出金。計算対象外の行は読みません。振替は `isTransfer` です。                |
| `/bs/portfolio`           | 口座と分類ごとの残高、株式と投資信託の評価額、取得額 (評価額 − 評価損益)、前日比。日付は取得した日 (JST) です。 |
| カードの `/accounts/show` | 次の引き落とし日と金額。`statementMonth` はページにある「YYYY年M月分」、なければ引き落とし日の前月です。        |

グループを選んでいると見える口座が限られるので、読む間だけ「グループ選択なし」に切り替え、終わったら元に戻します。

## ログインした状態

ログインした状態は `~/Library/Application Support/asset-dashboard/moneyforward-state.json` に保存します。
パーミッションは 0600 で、保存先は `MF_STATE_PATH` で変えられます。
保存した状態が有効な間はログインし直さないので、ワンタイムパスワードも使いません。

## Worker への送り方

取得した結果を取引の月ごとに分け、新しい月から順に `POST /api/ingest` に送ります。
どのリクエストにも口座とカードの引き落としをすべて入れ、スナップショットと保有銘柄は最も新しい月のリクエストにだけ入れます。
同じ日に何度実行しても、ingest は同じ行を上書きするだけです。
