CREATE TABLE `asset_history` (
	`date` text NOT NULL,
	`category` text NOT NULL,
	`amount` integer NOT NULL,
	PRIMARY KEY(`date`, `category`)
);
