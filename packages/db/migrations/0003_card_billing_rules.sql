-- Each card's settlement gains an optional billing rule. Stored settlements
-- keep their bank and start without a rule. drizzle-kit copied the new rule
-- columns from the old table, which has none, so the copy names only the
-- two old columns.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_card_settlement_accounts` (
	`card_account_id` integer PRIMARY KEY NOT NULL,
	`bank_account_id` integer NOT NULL,
	`closing_day` integer,
	`withdrawal_day` integer,
	`withdrawal_month_offset` integer,
	FOREIGN KEY (`card_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bank_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "card_settlement_accounts_billing_rule" CHECK((closing_day is null and withdrawal_day is null and withdrawal_month_offset is null) or (closing_day is not null and withdrawal_day is not null and withdrawal_month_offset is not null and closing_day between 1 and 31 and withdrawal_day between 1 and 31 and withdrawal_month_offset in (1, 2)))
);
--> statement-breakpoint
INSERT INTO `__new_card_settlement_accounts`("card_account_id", "bank_account_id") SELECT "card_account_id", "bank_account_id" FROM `card_settlement_accounts`;--> statement-breakpoint
DROP TABLE `card_settlement_accounts`;--> statement-breakpoint
ALTER TABLE `__new_card_settlement_accounts` RENAME TO `card_settlement_accounts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;