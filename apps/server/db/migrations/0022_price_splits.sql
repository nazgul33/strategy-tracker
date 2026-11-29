CREATE TABLE `price_splits` (
	`ticker` varchar(16) NOT NULL,
	`effective_on` date NOT NULL,
	`numerator` int NOT NULL,
	`denominator` int NOT NULL,
	`source` enum('provider','owner') NOT NULL,
	`recorded_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `price_splits_ticker_effective_on_pk` PRIMARY KEY(`ticker`,`effective_on`)
);
