ALTER TABLE `mr_fills` ADD `order_type` varchar(16);--> statement-breakpoint
ALTER TABLE `mr_fills` ADD `order_price` bigint;--> statement-breakpoint
ALTER TABLE `mr_fills` ADD `ordered_shares` int;