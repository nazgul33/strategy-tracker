CREATE TABLE `ib_vision_reviews` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`capture_id` int NOT NULL,
	`pending_fill_id` int NOT NULL,
	`ticker` varchar(16) NOT NULL,
	`outcome` enum('confirmed','rejected') NOT NULL,
	`detected_side` varchar(8),
	`detected_shares` int,
	`detected_price` bigint,
	`detected_filled_on` date,
	`detected_fee` int,
	`final_side` varchar(8),
	`final_shares` int,
	`final_price` bigint,
	`final_filled_on` date,
	`final_fee` int,
	`edited` boolean NOT NULL,
	`fee_overridden` boolean NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_vision_reviews_id` PRIMARY KEY(`id`),
	CONSTRAINT `ib_vision_reviews_pending_fill_unique` UNIQUE(`pending_fill_id`)
);
--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `detected_side` varchar(8);--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `detected_shares` int;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `detected_price` bigint;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `detected_fee` int;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `detected_filled_on` date;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `detected_at` timestamp;--> statement-breakpoint
CREATE INDEX `ib_vision_reviews_capture_idx` ON `ib_vision_reviews` (`capture_id`);