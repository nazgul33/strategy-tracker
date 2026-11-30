CREATE TABLE `ib_pending_fills` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`capture_id` int NOT NULL,
	`side` varchar(8) NOT NULL,
	`shares` int NOT NULL,
	`price` bigint NOT NULL,
	`fee` int,
	`filled_on` date NOT NULL,
	`date_read` boolean NOT NULL,
	`dup_price` bigint,
	`order_price` bigint,
	`status` enum('pending','confirmed','rejected') NOT NULL DEFAULT 'pending',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_pending_fills_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `capture_choices` MODIFY COLUMN `answer` enum('mr','vr','ib','cancel','pinned');--> statement-breakpoint
CREATE INDEX `ib_pending_fills_run_status_idx` ON `ib_pending_fills` (`run_id`,`status`);--> statement-breakpoint
CREATE INDEX `ib_pending_fills_capture_idx` ON `ib_pending_fills` (`capture_id`);