DELETE FROM `capture_choices`;--> statement-breakpoint
ALTER TABLE `capture_choices` MODIFY COLUMN `answer` enum('mr','vr','cancel','pinned');--> statement-breakpoint
ALTER TABLE `capture_choices` DROP COLUMN `ticker`;--> statement-breakpoint
ALTER TABLE `capture_choices` DROP COLUMN `mr_run_id`;--> statement-breakpoint
ALTER TABLE `capture_choices` DROP COLUMN `vr_run_id`;--> statement-breakpoint
ALTER TABLE `capture_choices` DROP COLUMN `fills_json`;