CREATE TABLE `vr_day_notices` (
	`run_id` int NOT NULL,
	`day` date NOT NULL,
	`kind` varchar(24) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `vr_day_notices_run_id_day_kind_pk` PRIMARY KEY(`run_id`,`day`,`kind`)
);
--> statement-breakpoint
CREATE TABLE `vr_idempotency_keys` (
	`run_id` int NOT NULL,
	`idem_key` varchar(64) NOT NULL,
	`route` varchar(8) NOT NULL,
	`body_hash` char(64) NOT NULL,
	`entity_id` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `vr_idempotency_keys_run_id_idem_key_pk` PRIMARY KEY(`run_id`,`idem_key`)
);
--> statement-breakpoint
ALTER TABLE `vr_cycles` MODIFY COLUMN `v_cents` bigint NOT NULL;--> statement-breakpoint
ALTER TABLE `vr_cycles` MODIFY COLUMN `band_min_cents` bigint NOT NULL;--> statement-breakpoint
ALTER TABLE `vr_cycles` MODIFY COLUMN `band_max_cents` bigint NOT NULL;--> statement-breakpoint
ALTER TABLE `vr_cycles` MODIFY COLUMN `open_pool_cents` bigint NOT NULL;--> statement-breakpoint
ALTER TABLE `vr_cycles` MODIFY COLUMN `buy_budget_cents` bigint NOT NULL;--> statement-breakpoint
ALTER TABLE `vr_cycles` MODIFY COLUMN `eval_cents` bigint;--> statement-breakpoint
ALTER TABLE `vr_cycles` MODIFY COLUMN `pool_before_cents` bigint;--> statement-breakpoint
CREATE INDEX `vr_idempotency_keys_created_idx` ON `vr_idempotency_keys` (`created_at`);
--> statement-breakpoint
INSERT IGNORE INTO vr_day_notices (run_id, day, kind) SELECT run_id, start_date, 'vr-cycle' FROM vr_cycles;
