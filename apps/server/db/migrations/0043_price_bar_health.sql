ALTER TABLE `price_bar_tickers` ADD `last_outcome` varchar(16);--> statement-breakpoint
ALTER TABLE `price_bar_tickers` ADD `last_outcome_at` timestamp;--> statement-breakpoint
ALTER TABLE `price_bar_tickers` ADD `fail_streak` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `price_bar_tickers` ADD `released_at` timestamp;