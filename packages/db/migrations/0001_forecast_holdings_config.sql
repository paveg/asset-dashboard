CREATE TABLE `balance_floors` (
	`account_id` integer,
	`floor` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `balance_floors_scope_unique` ON `balance_floors` (case when "account_id" is null then 0 else "account_id" end);--> statement-breakpoint
CREATE TABLE `card_settlement_accounts` (
	`card_account_id` integer PRIMARY KEY NOT NULL,
	`bank_account_id` integer NOT NULL,
	FOREIGN KEY (`card_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bank_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `card_withdrawals` (
	`card_account_id` integer NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`confirmed` integer NOT NULL,
	PRIMARY KEY(`card_account_id`, `date`),
	FOREIGN KEY (`card_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `holding_snapshots` (
	`holding_id` integer NOT NULL,
	`date` text NOT NULL,
	`value` integer NOT NULL,
	`cost` integer NOT NULL,
	`daily_change` integer,
	PRIMARY KEY(`holding_id`, `date`),
	FOREIGN KEY (`holding_id`) REFERENCES `holdings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `holdings` (
	`id` integer PRIMARY KEY NOT NULL,
	`external_id` text NOT NULL,
	`account_id` integer NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `holdings_external_id_unique` ON `holdings` (`external_id`);--> statement-breakpoint
CREATE TABLE `manual_flows` (
	`id` integer PRIMARY KEY NOT NULL,
	`account_id` integer NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`description` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `recurring_flows` (
	`id` integer PRIMARY KEY NOT NULL,
	`account_id` integer NOT NULL,
	`day_of_month` integer NOT NULL,
	`amount` integer NOT NULL,
	`description` text NOT NULL,
	`active` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
