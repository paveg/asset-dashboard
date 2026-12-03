# ミューテーションテストを回す

お金を決めるコードをわざと壊して、テストがその壊れ方に気づくかを測る手順です。
[StrykerJS](https://stryker-mutator.io/) が `>` を `>=` に、`+ 1` を `- 1` に、条件を `true` に、といった小さな変更 (ミュータント) を 1 つずつ入れ、そのたびに vitest を流します。
どれかのテストが落ちればそのミュータントは「killed」、全部通れば「survived」です。survived はテストが見ていない振る舞いがあるという印です。

## 対象

| パッケージ     | 壊すファイル                                                                    |
| -------------- | ------------------------------------------------------------------------------- |
| `packages/db`  | `src/domain/*.ts`、`src/queries/*.ts`、`src/repositories/save-scrape-result.ts` |
| `apps/crawler` | `src/moneyforward/parse.ts`、`src/moneyforward/build.ts`、`src/ingest-plan.ts`  |
| `apps/web`     | `src/client/*.ts` (`.tsx` は含めません)                                         |

設定は各パッケージの `stryker.config.mjs` と、共通部分の `stryker.base.mjs` にあります。
テストはいつもの `vitest.config.ts` で流れます。`packages/db` と `apps/web` は Workers プールとローカルの D1 で、crawler の e2e は含めません。

## 実行する

全パッケージを順に回します。

```sh
pnpm mutation
```

1 パッケージだけなら `--filter` で選びます。

```sh
pnpm --filter @asset-dashboard/db mutation
pnpm --filter @asset-dashboard/crawler mutation
pnpm --filter @asset-dashboard/web mutation
```

初回は全ミュータントを試すので、`packages/db` は手元の 8 コアで 40 分ほど、`apps/crawler` と `apps/web` は 2 分ほどかかります。
2 回目からは incremental モードで、前回の結果を `reports/stryker-incremental.json` から読み、変えたソースとテストに関わるミュータントだけを試します。何も変えていなければ数秒で終わります。
`reports/` は git に入れないので、この結果は手元にだけ残ります。CI はいつも全部を試します。
テストのフィクスチャやマイグレーションなど、壊す対象でもテストファイルでもないファイルの変更は incremental では拾えません。そういう変更のあとは全部やり直します。

```sh
pnpm --filter @asset-dashboard/db mutation --force
```

一部のファイルだけを試すときは `--mutate` で絞ります。ほかのファイルは前回の結果のまま表に残ります。
`src/domain/*.ts` のような glob はテストファイルも拾うので、ファイル名で指定します。

```sh
pnpm --filter @asset-dashboard/db mutation --mutate src/domain/card-billing.ts
```

## 結果を読む

終わるとコンソールにファイルごとの表が出ます。

- `% Mutation score total`: killed (と timeout) の数を、killed、survived、no cov の合計で割った値です。
- `# survived`: テストを流しても誰も落ちなかったミュータントの数です。
- `# no cov`: どのテストも通らない行にあるミュータントの数です。
- `# timeout`: テストが終わらなかったミュータントで、killed と同じに数えます。ループの条件を壊すと起きます。
- `# errors`: 入れた時点で読み込みに失敗したミュータントで、スコアには入りません。

詳しくは `reports/mutation/mutation.html` をブラウザで開きます。
ファイルを選ぶと、生き残ったミュータントが行ごとに赤く付き、クリックすると元のコード、置き換えたコード、その行を通ったテストが出ます。
同じ内容が `reports/mutation/mutation.json` にもあります。`reports/` は git に入れません。

生き残ったミュータントは次の順で見ます。

1. 金額、日付、件数を変えるのに survived しているもの。テストが見ていない振る舞いなので、その振る舞いを確かめるテストを足します。
2. 結果が変わらないもの (等価ミュータント)。たとえば最小値を求めるときの `<` と `<=` は、同じ値なら結果が同じです。テストは足しません。
3. ログやエラーメッセージの文字列。気にしません。

## CI

`.github/workflows/mutation.yml` が毎週月曜 03:00 (JST) に全パッケージを回します。
Actions の画面から手動でも、`mutation` ラベルを付けた PR でも回ります。ふつうの PR では回りません。

各パッケージの `thresholds.break` は、計測したスコアから少し下げた値です。スコアがそれを下回るとジョブが落ちます。
テストを足してスコアが上がったら、`break` も上げます。
HTML と JSON のレポートはジョブの artifact に入ります。
