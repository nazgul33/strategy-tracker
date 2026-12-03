CREATE TABLE `ib_reverse_changes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`cycle_id` int NOT NULL,
	`effective_on` date NOT NULL,
	`reverse_above_tenths` int,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_reverse_changes_id` PRIMARY KEY(`id`),
	CONSTRAINT `ib_reverse_changes_cycle_day_unique` UNIQUE(`cycle_id`,`effective_on`)
);
--> statement-breakpoint
ALTER TABLE `ib_cycles` ADD `reverse_above_tenths` int;--> statement-breakpoint
ALTER TABLE `ib_runs` ADD `reverse_above_tenths` int;--> statement-breakpoint
CREATE INDEX `ib_reverse_changes_run_idx` ON `ib_reverse_changes` (`run_id`);