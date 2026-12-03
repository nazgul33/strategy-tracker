ALTER TABLE `ib_cycles` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_reverse_changes` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_runs` ADD `reverse_on_price` boolean DEFAULT false NOT NULL;