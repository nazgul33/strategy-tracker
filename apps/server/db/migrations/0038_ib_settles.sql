UPDATE `ib_settled_days` SET `how` = 'manual' WHERE `how` IN ('fill','capture');--> statement-breakpoint
CREATE TABLE `ib_settles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`cycle_id` int NOT NULL,
	`how` enum('assumed','manual','close') NOT NULL,
	`ended_cycle` boolean NOT NULL,
	`fill_high_id` int NOT NULL,
	`correction_high_id` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_settles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `ib_settled_days` MODIFY COLUMN `how` enum('assumed','manual') NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_fills` ADD `settle_id` int;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `order_kind` varchar(16);--> statement-breakpoint
ALTER TABLE `ib_settled_days` ADD `settle_id` int;--> statement-breakpoint
CREATE INDEX `ib_settles_run_idx` ON `ib_settles` (`run_id`);