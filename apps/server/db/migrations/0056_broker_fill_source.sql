ALTER TABLE `mr_fills` MODIFY COLUMN `source` enum('capture','manual','seed','broker') NOT NULL;--> statement-breakpoint
ALTER TABLE `vr_fills` MODIFY COLUMN `source` enum('manual','capture','broker') NOT NULL;--> statement-breakpoint
ALTER TABLE `vr_pending_fills` MODIFY COLUMN `capture_id` int;--> statement-breakpoint
ALTER TABLE `ib_fills` MODIFY COLUMN `source` enum('manual','capture','assumed','broker') NOT NULL;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` MODIFY COLUMN `capture_id` int;--> statement-breakpoint
ALTER TABLE `mr_fills` ADD `broker_fill_id` int;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` ADD `broker_fill_id` int;--> statement-breakpoint
ALTER TABLE `vr_fills` ADD `broker_fill_id` int;--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD `broker_fill_id` int;--> statement-breakpoint
ALTER TABLE `ib_fills` ADD `broker_fill_id` int;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD `broker_fill_id` int;--> statement-breakpoint
ALTER TABLE `mr_fills` ADD CONSTRAINT `mr_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);--> statement-breakpoint
ALTER TABLE `mr_pending_fills` ADD CONSTRAINT `mr_pending_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);--> statement-breakpoint
ALTER TABLE `vr_fills` ADD CONSTRAINT `vr_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD CONSTRAINT `vr_pending_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);--> statement-breakpoint
ALTER TABLE `ib_fills` ADD CONSTRAINT `ib_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD CONSTRAINT `ib_pending_fills_broker_fill_unique` UNIQUE(`broker_fill_id`);--> statement-breakpoint
ALTER TABLE `mr_pending_fills` ADD CONSTRAINT `mr_pending_fills_one_source` CHECK (capture_id IS NULL OR broker_fill_id IS NULL);--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD CONSTRAINT `vr_pending_fills_one_source` CHECK ((capture_id IS NULL) <> (broker_fill_id IS NULL));--> statement-breakpoint
ALTER TABLE `ib_pending_fills` ADD CONSTRAINT `ib_pending_fills_one_source` CHECK ((capture_id IS NULL) <> (broker_fill_id IS NULL));