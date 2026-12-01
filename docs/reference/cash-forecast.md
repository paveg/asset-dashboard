# 残高予測の決まり

- 銀行の残高は、その口座の最新の `asset_snapshots` の合計です。その日付 `balanceDate` の終わりの残高とみなします。
- `balanceDate` 以前の入出金は、すでに残高に入っているので数えません。`balanceDate` の翌日から `to` までの入出金を日付順に足します。
- 予測の期間は `effectiveFrom` から `to` までです。`effectiveFrom` はふつう `from` です。`from` が `balanceDate` より前なら、予測は先のことだけを扱うので `balanceDate` になります。
- `startBalance` は `effectiveFrom` の始まりの残高です。`balanceDate` の翌日から `effectiveFrom` の前日までの入出金を含みます。`events`、`minBalance`、`minDate`、`floorBreachDate` は期間の中だけで求めます。
- スナップショットのない銀行は `balanceDate` が null で、`from` に残高 0 から始まります。
- 合計は、銀行ごとの `effectiveFrom` のうち最も遅い日から始まります。
- カードの引き落としは、`card_settlement_accounts` で設定した銀行から出ていきます。
- 引き落とし口座が未設定のカードの引き落としは、どの銀行の残高も動かさず、`unmappedCards` に並びます。合計には、どれかの銀行の `balanceDate` のうち最も遅い日より後の引き落としとして数えます。合計のイベントでは `accountExternalId` が null です。
- 毎月の入出金の日が月の日数を超えるときは、その月の最終日に動かします。31 日の入出金は 11 月なら 30 日、2 月なら 28 日か 29 日です。
- 同じ日の入出金は金額の小さい順に並べます。出金が入金より先に来るので、その日の最低残高がイベントとして現れます。
- 最低残高を設定していない銀行と合計の最低残高は 0 です。
- 振替の提案 (`suggestions`) は、最低残高を下回る銀行ごとに 1 つです。期限の早い銀行から順に、ほかの銀行の余裕から不足額 (`shortfall`) を集めます。余裕は、期間中の最低残高が自分の最低残高を超える額です。余裕のいちばん大きい銀行から取り、1 つで足りなければ次の銀行に分けます (`transfers`)。余裕は振替のたびに減るので、出した銀行が最低残高を下回ることはありません。余裕を使い切っても足りない額は `uncovered` です。期限は残高が初めて最低残高を下回る日の前日で、その日がその銀行の `effectiveFrom` より前なら `effectiveFrom` です。
