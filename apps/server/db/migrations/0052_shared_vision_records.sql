CREATE TABLE `capture_reads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`vision_call_id` int NOT NULL,
	`capture_id` int,
	`position` int NOT NULL,
	`side` varchar(8) NOT NULL,
	`ticker` varchar(16) NOT NULL,
	`shares` int NOT NULL,
	`price` bigint NOT NULL,
	`fee` int,
	`filled_on` date,
	`order_type` varchar(32),
	`order_price` bigint,
	`order_price_read` boolean NOT NULL,
	`ordered_shares` int,
	`order_time` char(8),
	`disposition` enum('row','duplicate','copy','conflict','set-aside','other-ticker','invalid') NOT NULL,
	`pending_strategy` enum('mr','ib','vr'),
	`pending_id` int,
	`correction_id` int,
	`cites` json,
	`set_aside_until` date,
	`sample_expected` boolean NOT NULL DEFAULT false,
	`legacy` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `capture_reads_id` PRIMARY KEY(`id`),
	CONSTRAINT `capture_reads_pending_unique` UNIQUE(`pending_strategy`,`pending_id`)
);
--> statement-breakpoint
CREATE TABLE `vision_calls` (
	`id` int AUTO_INCREMENT NOT NULL,
	`called_at` timestamp NOT NULL DEFAULT (now()),
	`source` enum('telegram','web') NOT NULL,
	`purpose` enum('read','mask') NOT NULL,
	`strategy` enum('mr','ib','vr'),
	`run_id` int,
	`model` varchar(128) NOT NULL,
	`prompt_version` char(12) NOT NULL,
	`outcome` enum('ok','empty','unparseable','incompatible','http','timeout','not-configured') NOT NULL,
	`detail` varchar(200),
	`fills` int NOT NULL,
	`ms` int NOT NULL,
	`image_hash` varchar(128) NOT NULL,
	CONSTRAINT `vision_calls_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `vision_reviews` (
	`id` int AUTO_INCREMENT NOT NULL,
	`read_id` int NOT NULL,
	`capture_id` int,
	`run_id` int NOT NULL,
	`outcome` enum('confirmed','rejected') NOT NULL,
	`final_side` varchar(8),
	`final_shares` int,
	`final_price` bigint,
	`final_filled_on` date,
	`final_fee` int,
	`final_order_price` bigint,
	`fee_overridden` boolean NOT NULL,
	`decided_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `vision_reviews_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `captures` ADD `vision_call_id` int;--> statement-breakpoint
ALTER TABLE `captures` ADD `masked` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `captures` ADD `sample_marked_at` timestamp;--> statement-breakpoint
CREATE INDEX `capture_reads_call_idx` ON `capture_reads` (`vision_call_id`);--> statement-breakpoint
CREATE INDEX `capture_reads_capture_idx` ON `capture_reads` (`capture_id`);--> statement-breakpoint
CREATE INDEX `vision_calls_strategy_called_idx` ON `vision_calls` (`strategy`,`called_at`);--> statement-breakpoint
CREATE INDEX `vision_reviews_read_idx` ON `vision_reviews` (`read_id`);--> statement-breakpoint
CREATE INDEX `vision_reviews_capture_idx` ON `vision_reviews` (`capture_id`);--> statement-breakpoint
CREATE INDEX `vision_reviews_run_decided_idx` ON `vision_reviews` (`run_id`,`decided_at`);--> statement-breakpoint
INSERT INTO `vision_calls` (`id`, `called_at`, `source`, `purpose`, `strategy`, `run_id`, `model`, `prompt_version`, `outcome`, `detail`, `fills`, `ms`, `image_hash`)
SELECT c.id, c.created_at, 'telegram', 'read', t.strategy, c.run_id, IF(t.strategy = 'vr', 'legacy', 'unknown'), IF(t.strategy = 'vr', 'legacy', 'unknown'), 'ok', NULL, t.fills, 0, c.image_hash
FROM captures c
JOIN (
	SELECT 'mr' AS strategy, capture_id, COUNT(*) AS fills FROM mr_pending_fills WHERE detected_at IS NOT NULL AND capture_id IS NOT NULL GROUP BY capture_id
	UNION ALL
	SELECT 'ib', capture_id, COUNT(*) FROM ib_pending_fills WHERE detected_at IS NOT NULL GROUP BY capture_id
	UNION ALL
	SELECT 'vr', capture_id, COUNT(*) FROM vr_pending_fills GROUP BY capture_id
) t ON t.capture_id = c.id
ORDER BY c.id;
--> statement-breakpoint
UPDATE `captures` c JOIN `vision_calls` v ON v.id = c.id SET c.vision_call_id = v.id;
--> statement-breakpoint
INSERT INTO `capture_reads` (`vision_call_id`, `capture_id`, `position`, `side`, `ticker`, `shares`, `price`, `fee`, `filled_on`, `order_type`, `order_price`, `order_price_read`, `ordered_shares`, `order_time`, `disposition`, `pending_strategy`, `pending_id`, `created_at`)
SELECT c.vision_call_id, p.capture_id, ROW_NUMBER() OVER (PARTITION BY p.capture_id ORDER BY p.id) - 1, COALESCE(p.detected_side, p.side), p.ticker, COALESCE(p.detected_shares, p.shares), COALESCE(p.detected_price, p.price), p.detected_fee, p.detected_filled_on, p.detected_order_type, p.detected_order_price, p.detected_order_price IS NOT NULL, p.detected_ordered_shares, p.detected_order_time, 'row', 'mr', p.id, p.created_at
FROM mr_pending_fills p
JOIN captures c ON c.id = p.capture_id
WHERE p.detected_at IS NOT NULL
ORDER BY p.id;
--> statement-breakpoint
INSERT INTO `capture_reads` (`vision_call_id`, `capture_id`, `position`, `side`, `ticker`, `shares`, `price`, `fee`, `filled_on`, `order_price`, `order_price_read`, `disposition`, `pending_strategy`, `pending_id`, `created_at`)
SELECT c.vision_call_id, p.capture_id, ROW_NUMBER() OVER (PARTITION BY p.capture_id ORDER BY p.id) - 1, COALESCE(p.detected_side, p.side), r.ticker, COALESCE(p.detected_shares, p.shares), COALESCE(p.detected_price, p.price), p.detected_fee, IF(p.date_read, p.detected_filled_on, NULL), p.order_price, p.order_price IS NOT NULL, 'row', 'ib', p.id, p.created_at
FROM ib_pending_fills p
JOIN captures c ON c.id = p.capture_id
JOIN strategy_runs r ON r.id = p.run_id
WHERE p.detected_at IS NOT NULL
ORDER BY p.id;
--> statement-breakpoint
INSERT INTO `capture_reads` (`vision_call_id`, `capture_id`, `position`, `side`, `ticker`, `shares`, `price`, `fee`, `filled_on`, `order_type`, `order_price`, `order_price_read`, `ordered_shares`, `order_time`, `disposition`, `pending_strategy`, `pending_id`, `legacy`, `created_at`)
SELECT c.vision_call_id, p.capture_id, ROW_NUMBER() OVER (PARTITION BY p.capture_id ORDER BY p.id) - 1, p.side, r.ticker, p.shares, p.price, p.fee, IF(p.date_read, p.filled_on, NULL), p.order_type, p.order_price, p.order_price IS NOT NULL, p.ordered_shares, p.order_time, 'row', 'vr', p.id, 1, p.created_at
FROM vr_pending_fills p
JOIN captures c ON c.id = p.capture_id
JOIN strategy_runs r ON r.id = p.run_id
ORDER BY p.id;
--> statement-breakpoint
INSERT INTO `vision_reviews` (`read_id`, `capture_id`, `run_id`, `outcome`, `final_side`, `final_shares`, `final_price`, `final_filled_on`, `final_fee`, `final_order_price`, `fee_overridden`, `decided_at`)
SELECT r.id, v.capture_id, v.run_id, v.outcome, v.final_side, v.final_shares, v.final_price, v.final_filled_on, v.final_fee, IF(v.outcome = 'confirmed', r.order_price, NULL), v.fee_overridden, v.created_at
FROM mr_vision_reviews v
JOIN capture_reads r ON r.pending_strategy = 'mr' AND r.pending_id = v.pending_fill_id
ORDER BY v.id;
--> statement-breakpoint
INSERT INTO `vision_reviews` (`read_id`, `capture_id`, `run_id`, `outcome`, `final_side`, `final_shares`, `final_price`, `final_filled_on`, `final_fee`, `final_order_price`, `fee_overridden`, `decided_at`)
SELECT r.id, v.capture_id, v.run_id, v.outcome, v.final_side, v.final_shares, v.final_price, v.final_filled_on, v.final_fee, IF(v.outcome = 'confirmed', r.order_price, NULL), v.fee_overridden, v.created_at
FROM ib_vision_reviews v
JOIN capture_reads r ON r.pending_strategy = 'ib' AND r.pending_id = v.pending_fill_id
ORDER BY v.id;
