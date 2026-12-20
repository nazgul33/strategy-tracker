CREATE TABLE `broker_accounts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`nickname` varchar(64) NOT NULL,
	`platform` varchar(16) NOT NULL,
	`account_last4` char(4) NOT NULL,
	`secrets_enc` text NOT NULL,
	`settings_json` text NOT NULL,
	`token_enc` text,
	`token_expires_at` timestamp,
	`last_check_json` text,
	`last_check_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `broker_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `broker_accounts_nickname_unique` UNIQUE(`nickname`)
);
--> statement-breakpoint
CREATE TABLE `broker_symbols` (
	`platform` varchar(16) NOT NULL,
	`ticker` varchar(16) NOT NULL,
	`order_exchange` varchar(8) NOT NULL,
	`price_exchange` varchar(8) NOT NULL,
	`resolved_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `broker_symbols_platform_ticker_pk` PRIMARY KEY(`platform`,`ticker`)
);
