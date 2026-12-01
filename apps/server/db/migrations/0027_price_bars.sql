CREATE TABLE `price_bar_tickers` (
	`ticker` varchar(16) NOT NULL,
	`source` enum('run','owner') NOT NULL,
	`backfilled_30m_at` timestamp,
	`backfilled_1h_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `price_bar_tickers_ticker` PRIMARY KEY(`ticker`)
);
--> statement-breakpoint
CREATE TABLE `price_bars` (
	`ticker` varchar(16) NOT NULL,
	`bar_size` enum('30m','1h') NOT NULL,
	`start_at` bigint NOT NULL,
	`trade_date` date NOT NULL,
	`session` enum('pre','regular','post') NOT NULL,
	`open` bigint NOT NULL,
	`high` bigint NOT NULL,
	`low` bigint NOT NULL,
	`close` bigint NOT NULL,
	`volume` bigint NOT NULL,
	`fetched_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `price_bars_ticker_bar_size_start_at_pk` PRIMARY KEY(`ticker`,`bar_size`,`start_at`)
);
--> statement-breakpoint
CREATE INDEX `price_bars_ticker_day_idx` ON `price_bars` (`ticker`,`bar_size`,`trade_date`);