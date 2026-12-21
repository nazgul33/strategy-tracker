import { describe, test, expect } from 'bun:test'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
const files = () => readdirSync(dir).filter((f) => /^\d{4}_broker_orders\.sql$/.test(f))
const statements = async () =>
  (await Bun.file(dir + files()[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')

describe('broker orders migration', () => {
  test('exactly one migration is named broker_orders', () => {
    expect(files()).toHaveLength(1)
  })

  test('the broker_orders migration is the generated SQL, pinned whole', async () => {
    expect(await statements()).toEqual([
      [
        'CREATE TABLE `broker_fills` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`broker_order_id` int NOT NULL,',
        '\t`exec_no` varchar(24) NOT NULL,',
        '\t`shares` int NOT NULL,',
        '\t`price` bigint NOT NULL,',
        '\t`fee` int,',
        '\t`filled_at` timestamp NOT NULL,',
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `broker_fills_id` PRIMARY KEY(`id`),',
        '\tCONSTRAINT `broker_fills_exec_unique` UNIQUE(`broker_order_id`,`exec_no`)',
        ');',
      ].join('\n'),
      [
        'CREATE TABLE `broker_orders` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`account_id` int NOT NULL,',
        '\t`run_id` int,',
        "\t`kind` enum('order','reservation') NOT NULL DEFAULT 'order',",
        '\t`parent_id` int,',
        '\t`strategy` varchar(32),',
        '\t`trade_date` date NOT NULL,',
        '\t`plan_ref` varchar(64),',
        "\t`origin` enum('app','owner','adopted') NOT NULL,",
        '\t`ticker` varchar(16) NOT NULL,',
        '\t`order_exchange` varchar(8) NOT NULL,',
        "\t`side` enum('buy','sell') NOT NULL,",
        "\t`type` enum('limit','market','loc','moc','loo','moo','other') NOT NULL,",
        '\t`price` bigint,',
        '\t`shares` int NOT NULL,',
        "\t`status` enum('asked','sending','open','partly','filled','cancelling','cancelled','refused','expired','unknown') NOT NULL,",
        '\t`filled_shares` int NOT NULL DEFAULT 0,',
        '\t`broker_order_no` varchar(24),',
        '\t`broker_order_date` date,',
        '\t`original_order_no` varchar(24),',
        '\t`starts_on` date,',
        '\t`ends_on` date,',
        '\t`placed_at` timestamp,',
        "\t`route` enum('run','wait','asked','personal','none') NOT NULL DEFAULT 'none',",
        '\t`asked_at` timestamp,',
        '\t`answered_at` timestamp,',
        '\t`taken_at` timestamp,',
        '\t`final_at` timestamp,',
        '\t`refusal_code` varchar(24),',
        '\t`refusal_text` varchar(255),',
        '\t`fee` bigint,',
        '\t`fee_shares` int,',
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\t`updated_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `broker_orders_id` PRIMARY KEY(`id`),',
        '\tCONSTRAINT `broker_orders_number_unique` UNIQUE(`account_id`,`kind`,`broker_order_date`,`broker_order_no`),',
        "\tCONSTRAINT `broker_orders_price_known` CHECK(price IS NOT NULL OR type IN ('market', 'moc', 'moo', 'other'))",
        ');',
      ].join('\n'),
      [
        'CREATE TABLE `run_brokers` (',
        '\t`run_id` int NOT NULL,',
        '\t`account_id` int NOT NULL,',
        "\t`level` enum('manual','semi','full') NOT NULL DEFAULT 'manual',",
        '\t`halted_reason` varchar(32),',
        '\t`halted_from` varchar(32),',
        '\t`halted_at` timestamp,',
        '\t`halt_detail_json` text,',
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\t`updated_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `run_brokers_run_id` PRIMARY KEY(`run_id`)',
        ');',
      ].join('\n'),
      'ALTER TABLE `broker_accounts` DROP INDEX `broker_accounts_nickname_unique`;',
      'ALTER TABLE `broker_accounts` ADD `retired_at` timestamp;',
      'ALTER TABLE `broker_accounts` ADD `live_nickname` varchar(64) GENERATED ALWAYS AS (IF(retired_at IS NULL, nickname, NULL)) STORED;',
      'ALTER TABLE `broker_accounts` ADD CONSTRAINT `broker_accounts_live_nickname_unique` UNIQUE(`live_nickname`);',
      'ALTER TABLE `broker_fills` ADD CONSTRAINT `broker_fills_order_fk` FOREIGN KEY (`broker_order_id`) REFERENCES `broker_orders`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `broker_orders` ADD CONSTRAINT `broker_orders_account_fk` FOREIGN KEY (`account_id`) REFERENCES `broker_accounts`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `broker_orders` ADD CONSTRAINT `broker_orders_run_fk` FOREIGN KEY (`run_id`) REFERENCES `strategy_runs`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `broker_orders` ADD CONSTRAINT `broker_orders_parent_fk` FOREIGN KEY (`parent_id`) REFERENCES `broker_orders`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `run_brokers` ADD CONSTRAINT `run_brokers_run_fk` FOREIGN KEY (`run_id`) REFERENCES `strategy_runs`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `run_brokers` ADD CONSTRAINT `run_brokers_account_fk` FOREIGN KEY (`account_id`) REFERENCES `broker_accounts`(`id`) ON DELETE no action ON UPDATE no action;',
      'CREATE INDEX `broker_orders_run_idx` ON `broker_orders` (`run_id`,`trade_date`);',
      'CREATE INDEX `run_brokers_account_idx` ON `run_brokers` (`account_id`);',
      'ALTER TABLE `mr_fills` ADD CONSTRAINT `mr_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `mr_pending_fills` ADD CONSTRAINT `mr_pending_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `vr_fills` ADD CONSTRAINT `vr_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `vr_pending_fills` ADD CONSTRAINT `vr_pending_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `ib_fills` ADD CONSTRAINT `ib_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;',
      'ALTER TABLE `ib_pending_fills` ADD CONSTRAINT `ib_pending_fills_broker_fill_fk` FOREIGN KEY (`broker_fill_id`) REFERENCES `broker_fills`(`id`) ON DELETE no action ON UPDATE no action;',
    ])
  })

  test('the six broker_fill_id foreign keys come after broker_fills is created', async () => {
    const all = await statements()
    const created = all.findIndex((s) => s.startsWith('CREATE TABLE `broker_fills`'))
    expect(created).toBeGreaterThanOrEqual(0)
    for (const t of ['mr_pending_fills', 'mr_fills', 'vr_pending_fills', 'vr_fills', 'ib_pending_fills', 'ib_fills']) {
      const at = all.findIndex((s) => s.includes('ADD CONSTRAINT `' + t + '_broker_fill_fk`'))
      expect(at).toBeGreaterThan(created)
    }
  })

  test('the price check names bare columns', async () => {
    const text = (await statements()).join('\n')
    expect(text).toContain('price IS NOT NULL OR type IN')
    expect(text).not.toContain('`broker_orders`.`price`')
  })

  test('the live nickname is a stored generated column carrying the unique index', async () => {
    const all = await statements()
    const col = all.findIndex((s) => s.includes('ADD `live_nickname` varchar(64) GENERATED ALWAYS AS (IF(retired_at IS NULL, nickname, NULL)) STORED'))
    const drop = all.findIndex((s) => s.includes('DROP INDEX `broker_accounts_nickname_unique`'))
    const unique = all.findIndex((s) => s.includes('ADD CONSTRAINT `broker_accounts_live_nickname_unique` UNIQUE(`live_nickname`)'))
    expect(col).toBeGreaterThanOrEqual(0)
    expect(drop).toBeGreaterThanOrEqual(0)
    expect(unique).toBeGreaterThan(col)
  })
})
