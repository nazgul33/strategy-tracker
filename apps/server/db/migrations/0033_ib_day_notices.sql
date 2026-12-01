CREATE TABLE `ib_day_notices` (
	`run_id` int NOT NULL,
	`trade_date` date NOT NULL,
	`kind` enum('take-profit','settle-waiting') NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ib_day_notices_run_id_trade_date_kind_pk` PRIMARY KEY(`run_id`,`trade_date`,`kind`)
);
