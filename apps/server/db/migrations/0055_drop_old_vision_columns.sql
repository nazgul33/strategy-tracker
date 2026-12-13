DROP TABLE `mr_vision_reviews`;--> statement-breakpoint
DROP TABLE `ib_vision_reviews`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_side`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_shares`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_price`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_filled_on`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_fee`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_order_type`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_order_price`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_ordered_shares`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_order_time`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `detected_at`;--> statement-breakpoint
ALTER TABLE `mr_pending_fills` DROP COLUMN `fee_override`;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` DROP COLUMN `detected_side`;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` DROP COLUMN `detected_shares`;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` DROP COLUMN `detected_price`;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` DROP COLUMN `detected_fee`;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` DROP COLUMN `detected_filled_on`;--> statement-breakpoint
ALTER TABLE `ib_pending_fills` DROP COLUMN `detected_at`;