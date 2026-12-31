CREATE TABLE `ib_day_cancels` (
	`run_id` int NOT NULL,
	`trade_date` date NOT NULL,
	`cause` enum('split','pause') NOT NULL,
	`split_on` date,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_day_cancels_run_id_trade_date_pk` PRIMARY KEY(`run_id`,`trade_date`)
);
--> statement-breakpoint
CREATE TABLE `ib_day_plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`trade_date` date NOT NULL,
	`part` enum('limit','close') NOT NULL,
	`cycle_seq` int,
	`orders_json` text NOT NULL,
	`price` bigint,
	`price_source` enum('premarket','regular','candle','last-close','provisional-close'),
	`price_at` bigint,
	`candle_size` enum('30m','1h'),
	`candle_start_at` bigint,
	`state_json` mediumtext NOT NULL,
	`explain_json` mediumtext NOT NULL,
	`engine_version` int NOT NULL,
	`fixed_at` bigint NOT NULL,
	CONSTRAINT `ib_day_plans_id` PRIMARY KEY(`id`),
	CONSTRAINT `ib_day_plans_day_part_unique` UNIQUE(`run_id`,`trade_date`,`part`)
);
--> statement-breakpoint
ALTER TABLE `ib_day_logs` MODIFY COLUMN `kind` enum('morning','resend','provisional','skipped','paused','changed','cancelled') NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_day_notices` MODIFY COLUMN `kind` enum('take-profit','settle-waiting','split-fraction','books-changed','market-open') NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_reference_prices` MODIFY COLUMN `source` enum('premarket','regular') NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_day_logs` ADD `parts` enum('limit','close','both');--> statement-breakpoint
ALTER TABLE `ib_reference_prices` ADD `priced_at` bigint;