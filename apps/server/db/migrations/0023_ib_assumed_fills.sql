CREATE TABLE `ib_settled_days` (
	`run_id` int NOT NULL,
	`trade_date` date NOT NULL,
	`how` enum('assumed','manual','capture','fill') NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_settled_days_run_id_trade_date_pk` PRIMARY KEY(`run_id`,`trade_date`)
);
--> statement-breakpoint
ALTER TABLE `ib_fills` MODIFY COLUMN `source` enum('manual','capture','assumed') NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_fills` ADD `order_price` bigint;--> statement-breakpoint
ALTER TABLE `ib_runs` ADD `assume_from` date;
--> statement-breakpoint
UPDATE `ib_runs` SET `assume_from` = DATE_ADD(DATE(DATE_SUB(UTC_TIMESTAMP(), INTERVAL 4 HOUR)), INTERVAL 1 DAY);
