ALTER TABLE `mr_fill_corrections` ADD `proposed_shares` int;--> statement-breakpoint
ALTER TABLE `mr_fills` ADD `order_time` char(8);--> statement-breakpoint
ALTER TABLE `mr_pending_fills` ADD `detected_order_time` char(8);--> statement-breakpoint
CREATE INDEX `capture_choices_chat_created_idx` ON `capture_choices` (`chat_id`,`created_at`);