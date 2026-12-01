-- The key moves from (card, date) to (card, statement). Stored rows have no
-- statement month, so they are not copied. The next ingest writes every
-- card's upcoming statements again.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_card_withdrawals` (
	`card_account_id` integer NOT NULL,
	`statement_month` text NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`confirmed` integer NOT NULL,
	PRIMARY KEY(`card_account_id`, `statement_month`),
	FOREIGN KEY (`card_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
DROP TABLE `card_withdrawals`;--> statement-breakpoint
ALTER TABLE `__new_card_withdrawals` RENAME TO `card_withdrawals`;--> statement-breakpoint
PRAGMA foreign_keys=ON;