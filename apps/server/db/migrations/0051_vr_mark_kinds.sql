ALTER TABLE `vr_pending_fills` ADD `dup_kind` varchar(12);--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD `dup_on` date;--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD `dup_shares` int;--> statement-breakpoint
ALTER TABLE `vr_pending_fills` ADD `dup_order_price` bigint;