CREATE TABLE `ib_corrections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`kind` enum('split','manual','none','cash') NOT NULL,
	`effective_on` date NOT NULL,
	`ratio_num` int,
	`ratio_den` int,
	`shares` int,
	`avg_price` bigint,
	`amount_cents` int,
	`note` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_corrections_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ib_cycles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`seq` int NOT NULL,
	`start_date` date NOT NULL,
	`pool_cents` int NOT NULL,
	`surplus_cents` int NOT NULL,
	`splits` int NOT NULL,
	`volatility_ppm` int NOT NULL,
	`cost_ppm` int NOT NULL,
	`open_fill_id` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_cycles_id` PRIMARY KEY(`id`),
	CONSTRAINT `ib_cycles_run_seq_unique` UNIQUE(`run_id`,`seq`)
);
--> statement-breakpoint
CREATE TABLE `ib_day_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`trade_date` date NOT NULL,
	`kind` enum('morning','resend','provisional','skipped','paused') NOT NULL,
	`state_json` text NOT NULL,
	`orders_json` text NOT NULL,
	`explain_json` text NOT NULL,
	`engine_version` int NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_day_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ib_fills` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`side` varchar(8) NOT NULL,
	`shares` int NOT NULL,
	`price` bigint NOT NULL,
	`fee` int NOT NULL,
	`filled_on` date NOT NULL,
	`source` enum('manual','capture') NOT NULL,
	`order_kind` varchar(16),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_fills_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ib_holds` (
	`id` int AUTO_INCREMENT NOT NULL,
	`run_id` int NOT NULL,
	`from_date` date NOT NULL,
	`to_date` date,
	`reason` enum('owner','split-suspected','no-data') NOT NULL,
	CONSTRAINT `ib_holds_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ib_reference_prices` (
	`ticker` varchar(16) NOT NULL,
	`trade_date` date NOT NULL,
	`price` bigint NOT NULL,
	`source` enum('premarket','last-close') NOT NULL,
	CONSTRAINT `ib_reference_prices_ticker_trade_date_pk` PRIMARY KEY(`ticker`,`trade_date`)
);
--> statement-breakpoint
CREATE TABLE `ib_runs` (
	`run_id` int NOT NULL,
	`splits` int NOT NULL,
	`pool_cents` int NOT NULL,
	`volatility_ppm` int NOT NULL,
	`take_profit_ppm` int NOT NULL,
	`take_profit_type` enum('normal','loc') NOT NULL,
	`acceptance_ppm` int NOT NULL DEFAULT 300000,
	`first_big_ppm` int NOT NULL DEFAULT 100000,
	`mid_big_ppm` int NOT NULL DEFAULT 150000,
	`ladder_cover_ppm` int NOT NULL DEFAULT 300000,
	`ladder_max_rows` int NOT NULL DEFAULT 30,
	`compounding` boolean NOT NULL DEFAULT false,
	`hold_reason` enum('split-suspected'),
	CONSTRAINT `ib_runs_run_id` PRIMARY KEY(`run_id`)
);
--> statement-breakpoint
CREATE INDEX `ib_corrections_run_idx` ON `ib_corrections` (`run_id`);--> statement-breakpoint
CREATE INDEX `ib_day_logs_run_date_idx` ON `ib_day_logs` (`run_id`,`trade_date`);--> statement-breakpoint
CREATE INDEX `ib_fills_run_idx` ON `ib_fills` (`run_id`);--> statement-breakpoint
CREATE INDEX `ib_holds_run_idx` ON `ib_holds` (`run_id`);