ALTER TABLE `ib_day_notices` MODIFY COLUMN `kind` enum('take-profit','settle-waiting','split-fraction') NOT NULL;--> statement-breakpoint
ALTER TABLE `price_splits` ADD `kept_apart` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_holds` ADD `split_trigger` enum('closes','missing','premarket');--> statement-breakpoint
ALTER TABLE `ib_holds` ADD `price_before` bigint;--> statement-breakpoint
ALTER TABLE `ib_holds` ADD `price_after` bigint;