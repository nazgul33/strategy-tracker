CREATE TABLE `run_split_events` (
	`run_id` int NOT NULL,
	`effective_on` date NOT NULL,
	`found` enum('missing','jump','due','pending','recorded','removed') NOT NULL,
	`numerator` int,
	`denominator` int,
	`seen_json` text,
	`was` enum('active','paused') NOT NULL,
	`opened_at` bigint NOT NULL,
	`told_at` bigint,
	`asked_at` bigint,
	`voided_json` text,
	`orders_wait` boolean NOT NULL DEFAULT false,
	`had_fills` boolean NOT NULL DEFAULT false,
	`closed_at` bigint,
	`closed_by` enum('answered','resumed','gone'),
	CONSTRAINT `run_split_events_run_id_effective_on_pk` PRIMARY KEY(`run_id`,`effective_on`)
);
--> statement-breakpoint
ALTER TABLE `ib_day_plans` DROP INDEX `ib_day_plans_day_part_unique`;--> statement-breakpoint
ALTER TABLE `strategy_runs` ADD `pause_cause` varchar(16);--> statement-breakpoint
ALTER TABLE `strategy_runs` ADD `pause_line_on` date;--> statement-breakpoint
ALTER TABLE `ib_day_plans` ADD `voided` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_day_plans` ADD CONSTRAINT `ib_day_plans_day_part_unique` UNIQUE(`run_id`,`trade_date`,`part`,`voided`);--> statement-breakpoint
INSERT INTO `run_split_events` (`run_id`, `effective_on`, `found`, `numerator`, `denominator`, `was`, `opened_at`, `asked_at`)
SELECT k.`run_id`, k.`effective_on`, IF(p.`ticker` IS NULL, 'due', 'recorded'), COALESCE(p.`numerator`, c.`numerator`), COALESCE(p.`denominator`, c.`denominator`),
	IF(r.`status` = 'paused', 'paused', 'active'), UNIX_TIMESTAMP(k.`asked_at`), UNIX_TIMESTAMP(k.`asked_at`)
FROM `run_split_asks` k
JOIN `strategy_runs` r ON r.`id` = k.`run_id` AND r.`status` <> 'closed'
LEFT JOIN `price_splits` p ON p.`ticker` = UPPER(TRIM(r.`ticker`)) AND p.`effective_on` = k.`effective_on`
LEFT JOIN `split_calendar` c ON c.`ticker` = UPPER(TRIM(r.`ticker`)) AND c.`effective_on` = k.`effective_on` AND c.`numerator` >= 1 AND c.`denominator` >= 1;--> statement-breakpoint
UPDATE `run_split_events` e
JOIN (
	SELECT q.`run_id`, q.`effective_on`, MAX(a.`created_at`) AS `answered_at`
	FROM `run_split_events` q
	JOIN `run_split_answers` a ON a.`run_id` = q.`run_id` AND ABS(DATEDIFF(a.`effective_on`, q.`effective_on`)) <= 6
	GROUP BY q.`run_id`, q.`effective_on`
) m ON m.`run_id` = e.`run_id` AND m.`effective_on` = e.`effective_on`
SET e.`closed_at` = UNIX_TIMESTAMP(m.`answered_at`), e.`closed_by` = 'answered';
