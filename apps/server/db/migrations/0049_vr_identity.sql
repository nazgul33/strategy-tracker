CREATE TABLE `vr_capture_shown` (
	`id` int AUTO_INCREMENT NOT NULL,
	`capture_id` int NOT NULL,
	`run_id` int NOT NULL,
	`filled_on` date NOT NULL,
	`side` varchar(8) NOT NULL,
	`fill_id` int,
	`pending_id` int,
	`updates` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `vr_capture_shown_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `vr_fills` ADD `order_type` varchar(32);--> statement-breakpoint
ALTER TABLE `vr_fills` ADD `ordered_shares` int;--> statement-breakpoint
ALTER TABLE `vr_fills` ADD `order_time` char(8);--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD `order_type` varchar(32);--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD `ordered_shares` int;--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD `order_time` char(8);--> statement-breakpoint
CREATE INDEX `vr_capture_shown_run_day_side_idx` ON `vr_capture_shown` (`run_id`,`filled_on`,`side`);--> statement-breakpoint
CREATE INDEX `vr_capture_shown_capture_idx` ON `vr_capture_shown` (`capture_id`);
--> statement-breakpoint
ALTER TABLE `vr_idempotency_keys` MODIFY COLUMN `idem_key` varchar(64) COLLATE ascii_bin NOT NULL;
