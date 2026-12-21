CREATE TABLE `broker_fills` (
	`id` int AUTO_INCREMENT NOT NULL,
	`broker_order_id` int NOT NULL,
	`exec_no` varchar(24) NOT NULL,
	`shares` int NOT NULL,
	`price` bigint NOT NULL,
	`fee` int,
	`filled_at` timestamp NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `broker_fills_id` PRIMARY KEY(`id`),
	CONSTRAINT `broker_fills_exec_unique` UNIQUE(`broker_order_id`,`exec_no`)
);
--> statement-breakpoint
CREATE TABLE `broker_orders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`account_id` int NOT NULL,
	`run_id` int,
	`kind` enum('order','reservation') NOT NULL DEFAULT 'order',
	`parent_id` int,
	`strategy` varchar(32),
	`trade_date` date NOT NULL,
	`plan_ref` varchar(64),
	`origin` enum('app','owner','adopted') NOT NULL,
	`ticker` varchar(16) NOT NULL,
	`order_exchange` varchar(8) NOT NULL,
	`side` enum('buy','sell') NOT NULL,
	`type` enum('limit','market','loc','moc','loo','moo','other') NOT NULL,
	`price` bigint,
	`shares` int NOT NULL,
	`status` enum('asked','sending','open','partly','filled','cancelling','cancelled','refused','expired','unknown') NOT NULL,
	`filled_shares` int NOT NULL DEFAULT 0,
	`broker_order_no` varchar(24),
	`broker_order_date` date,
	`original_order_no` varchar(24),
	`starts_on` date,
	`ends_on` date,
	`placed_at` timestamp,
	`route` enum('run','wait','asked','personal','none') NOT NULL DEFAULT 'none',
	`asked_at` timestamp,
	`answered_at` timestamp,
	`taken_at` timestamp,
	`final_at` timestamp,
	`refusal_code` varchar(24),
	`refusal_text` varchar(255),
	`fee` bigint,
	`fee_shares` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `broker_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `broker_orders_number_unique` UNIQUE(`account_id`,`kind`,`broker_order_date`,`broker_order_no`),
	CONSTRAINT `broker_orders_price_known` CHECK(price IS NOT NULL OR type IN ('market', 'moc', 'moo', 'other'))
);
--> statement-breakpoint
CREATE TABLE `run_brokers` (
	`run_id` int NOT NULL,
	`account_id` int NOT NULL,
	`level` enum('manual','semi','full') NOT NULL DEFAULT 'manual',
	`halted_reason` varchar(32),
	`halted_from` varchar(32),
	`halted_at` timestamp,
	`halt_detail_json` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `run_brokers_run_id` PRIMARY KEY(`run_id`)
);
--> statement-breakpoint
ALTER TABLE `broker_accounts` DROP INDEX `broker_accounts_nickname_unique`;--> statement-breakpoint
ALTER TABLE `broker_accounts` ADD `retired_at` timestamp;--> statement-breakpoint
ALTER TABLE `broker_accounts` ADD `live_nickname` varchar(64) GENERATED ALWAYS AS (IF(retired_at IS NULL, nickname, NULL)) STORED;--> statement-breakpoint
ALTER TABLE `broker_accounts` ADD CONSTRAINT `broker_accounts_live_nickname_unique` UNIQUE(`live_nickname`);--> statement-breakpoint
ALTER TABLE `broker_fills` ADD CONSTRAINT `broker_fills_order_fk` FOREIGN KEY (`broker_order_id`) REFERENCES `broker_orders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `broker_orders` ADD CONSTRAINT `broker_orders_account_fk` FOREIGN KEY (`account_id`) REFERENCES `broker_accounts`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `broker_orders` ADD CONSTRAINT `broker_orders_run_fk` FOREIGN KEY (`run_id`) REFERENCES `strategy_runs`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `broker_orders` ADD CONSTRAINT `broker_orders_parent_fk` FOREIGN KEY (`parent_id`) REFERENCES `broker_orders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `run_brokers` ADD CONSTRAINT `run_brokers_run_fk` FOREIGN KEY (`run_id`) REFERENCES `strategy_runs`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `run_brokers` ADD CONSTRAINT `run_brokers_account_fk` FOREIGN KEY (`account_id`) REFERENCES `broker_accounts`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `broker_orders_run_idx` ON `broker_orders` (`run_id`,`trade_date`);--> statement-breakpoint
CREATE INDEX `run_brokers_account_idx` ON `run_brokers` (`account_id`);--> statement-breakpoint
ALTER TABLE `mr_fills` ADD CONSTRAINT `mr_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` ADD CONSTRAINT `mr_pending_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `vr_fills` ADD CONSTRAINT `vr_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD CONSTRAINT `vr_pending_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ib_fills` ADD CONSTRAINT `ib_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD CONSTRAINT `ib_pending_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;