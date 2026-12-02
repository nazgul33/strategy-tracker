ALTER TABLE `price_bar_tickers` MODIFY COLUMN `source` enum('run','owner','sim') NOT NULL;--> statement-breakpoint
ALTER TABLE `price_bar_tickers` ADD `sim_used_on` date;--> statement-breakpoint
ALTER TABLE `price_bar_tickers` ADD `used_on` date;--> statement-breakpoint
ALTER TABLE `price_bar_tickers` ADD `removal_told_on` date;