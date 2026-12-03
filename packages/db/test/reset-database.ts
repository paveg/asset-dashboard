// Children before parents, so foreign keys hold after every statement.
const TABLES = [
  "balance_floors",
  "manual_flows",
  "recurring_flows",
  "card_settlement_accounts",
  "asset_history",
  "liability_snapshots",
  "cash_flow_reads",
  "card_withdrawals",
  "holding_snapshots",
  "holdings",
  "asset_snapshots",
  "transactions",
  "accounts",
];

export async function resetDatabase(db: D1Database): Promise<void> {
  await db.batch(TABLES.map((table) => db.prepare(`delete from ${table}`)));
}
