# 残高予測の決まり

`GET /api/cash-forecast` が返す残高予測の計算方法です。
計算は `packages/db/src/domain/cash-flow.ts` の `projectCashFlow` と `suggestTransfers`、D1 からの読み出しは `packages/db/src/queries/cash-forecast.ts` にあります。
この決まりにした理由は[設計の背景](../explanation/design.md)に書いています。

## 起点の残高

- 銀行の残高は、その口座の最新の `asset_snapshots` を足した額です。この額を、その日付 `balanceDate` が終わった時点の残高とみなします。
- `balanceDate` 以前の入出金は、すでに残高に入っているので数えません。`balanceDate` の翌日から `to` までの入出金を日付順に足していきます。
- スナップショットがない銀行は `balanceDate` が `null` で、`from` の時点で残高 0 から始めます。

## 予測の期間

- 銀行ごとの期間は `effectiveFrom` から `to` までです。
- `effectiveFrom` はふつう `from` と同じです。`from` が `balanceDate` より前のときだけ `balanceDate` になります。スナップショットより前の残高は予測しません。
- `startBalance` は `effectiveFrom` の始まりの残高です。`balanceDate` の翌日から `effectiveFrom` の前日までの入出金を含みます。
- `events`、`minBalance`、`minDate`、`floorBreachDate` は期間の中だけで求めます。
- 合計 (`total`) の期間は、銀行ごとの `effectiveFrom` のうち最も遅い日から始まります。

## 入出金の並べ方

- 毎月の入出金は `active` が `true` のものだけを数えます。
- 毎月の入出金の日がその月にないときは、月の最終日に動かします。`dayOfMonth` が 31 なら、11 月は 30 日、2 月は 28 日か 29 日です。
- 同じ日の入出金は金額の小さい順に並べます。出金が入金より先に来るので、その日の最低残高がイベントとして現れます。

## カードの引き落とし

- 引き落としは、`card_settlement_accounts` で設定した銀行の残高から引きます。
- 引き落とし口座が未設定のカードは、どの銀行の残高も動かしません。`from` から `to` までの引き落としを `unmappedCards` に並べます。
- 未設定のカードの引き落としは合計にだけ数えます。数えるのは、銀行の `balanceDate` のうち最も遅い日より後の引き落としです。スナップショットのある銀行がなければ、`from` 以降の引き落としを数えます。合計の `events` では、この引き落としの `accountExternalId` が `null` です。

## 最低残高と振替の提案

- 最低残高を設定していない銀行と合計の最低残高は 0 です。
- 残高が初めて最低残高を下回った日が `floorBreachDate` です。
- 振替の提案 (`suggestions`) は、最低残高を下回る銀行ごとに 1 つ出ます。
- 各銀行の余裕は、期間中の最低残高が自分の最低残高を上回る額です。
- 期限の早い銀行から順に、ほかの銀行の余裕で不足額 (`shortfall`) を埋めます。余裕の大きい銀行から取り、1 つで足りなければ次の銀行からも取ります (`transfers`)。
- 振替のたびに出した銀行の余裕が減るので、出した銀行が最低残高を下回ることはありません。
- 余裕を使い切っても足りない額は `uncovered` です。
- 期限 (`deadline`) は `floorBreachDate` の前日です。その日がその銀行の `effectiveFrom` より前なら `effectiveFrom` にします。
