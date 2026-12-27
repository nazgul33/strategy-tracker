CREATE TABLE `broker_account_reads` (
	`account_id` int NOT NULL,
	`last_read_at` timestamp,
	`last_tried_at` timestamp,
	`failed_at` timestamp,
	`failures` int NOT NULL DEFAULT 0,
	`failure` varchar(16),
	`told_at` timestamp,
	`told_failure` varchar(16),
	CONSTRAINT `broker_account_reads_account_id` PRIMARY KEY(`account_id`)
);
--> statement-breakpoint
ALTER TABLE `broker_account_reads` ADD CONSTRAINT `broker_account_reads_account_id_broker_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `broker_accounts`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO `broker_account_reads` (`account_id`, `last_read_at`, `last_tried_at`) SELECT `id`, now(), now() FROM `broker_accounts` WHERE `retired_at` IS NULL;
