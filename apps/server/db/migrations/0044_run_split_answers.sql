CREATE TABLE `run_split_answers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`ticker` varchar(16) NOT NULL,
	`effective_on` date NOT NULL,
	`numerator` int NOT NULL,
	`denominator` int NOT NULL,
	`kind` enum('confirmed','edited','none','auto') NOT NULL,
	`shares_after` int,
	`cash_in_lieu_cents` bigint NOT NULL DEFAULT 0,
	`shares_before` int NOT NULL,
	`state_before` mediumtext,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `run_split_answers_id` PRIMARY KEY(`id`),
	CONSTRAINT `run_split_answers_run_day_idx` UNIQUE(`run_id`,`effective_on`)
);
--> statement-breakpoint
CREATE TABLE `run_split_asks` (
	`run_id` int NOT NULL,
	`effective_on` date NOT NULL,
	`asked_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `run_split_asks_run_id_effective_on_pk` PRIMARY KEY(`run_id`,`effective_on`)
);
