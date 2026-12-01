CREATE TABLE `split_calendar` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ticker` varchar(16) NOT NULL,
	`effective_on` date NOT NULL,
	`numerator` int,
	`denominator` int,
	`ratio_text` varchar(32) NOT NULL,
	`source` enum('nasdaq') NOT NULL,
	`first_seen_at` timestamp NOT NULL DEFAULT (now()),
	`last_seen_at` timestamp NOT NULL DEFAULT (now()),
	`missed` int NOT NULL DEFAULT 0,
	`dismissed_at` timestamp,
	`ask_after` date,
	`acknowledged_at` timestamp,
	`announced_at` timestamp,
	`gone_told_at` timestamp,
	`asked_at` timestamp,
	CONSTRAINT `split_calendar_id` PRIMARY KEY(`id`),
	CONSTRAINT `split_calendar_source_ticker_day_idx` UNIQUE(`source`,`ticker`,`effective_on`)
);
--> statement-breakpoint
ALTER TABLE `price_bar_tickers` ADD `asked_at` timestamp;--> statement-breakpoint
CREATE INDEX `split_calendar_ticker_idx` ON `split_calendar` (`ticker`);