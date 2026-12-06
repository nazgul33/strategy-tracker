CREATE TABLE `price_split_pending` (
	`ticker` varchar(16) NOT NULL,
	`effective_on` date NOT NULL,
	`numerator` int NOT NULL,
	`denominator` int NOT NULL,
	`quiet` boolean NOT NULL,
	`first_seen_at` timestamp NOT NULL DEFAULT (now()),
	`last_tried_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `price_split_pending_ticker_effective_on_pk` PRIMARY KEY(`ticker`,`effective_on`)
);
