import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('ib sim migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0035 creates the three ib_sim tables, and nothing else', async () => {
    const files = [...new Bun.Glob('0035_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0035_ib_sims.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      [
        'CREATE TABLE `ib_sim_cycles` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`sim_id` int NOT NULL,',
        '\t`seq` int NOT NULL,',
        '\t`start_date` date NOT NULL,',
        '\t`end_date` date,',
        '\t`days` int NOT NULL,',
        '\t`pool_cents` bigint NOT NULL,',
        '\t`surplus_cents` bigint NOT NULL,',
        '\t`splits` int NOT NULL,',
        '\t`volatility_ppm` int NOT NULL,',
        '\t`cost_ppm` int NOT NULL,',
        '\t`highest_t` varchar(16) NOT NULL,',
        '\t`reverse_days` int NOT NULL,',
        '\t`fees_cents` bigint NOT NULL,',
        '\t`result_cents` bigint NOT NULL,',
        '\t`ended` boolean NOT NULL,',
        '\tCONSTRAINT `ib_sim_cycles_id` PRIMARY KEY(`id`),',
        '\tCONSTRAINT `ib_sim_cycles_sim_seq_unique` UNIQUE(`sim_id`,`seq`)',
        ');',
      ].join('\n'),
      [
        'CREATE TABLE `ib_sim_days` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`sim_id` int NOT NULL,',
        '\t`cycle_seq` int NOT NULL,',
        '\t`trade_date` date NOT NULL,',
        '\t`kind` varchar(16) NOT NULL,',
        '\t`reverse_day` int NOT NULL,',
        '\t`t` varchar(16) NOT NULL,',
        '\t`ref_price` bigint,',
        "\t`ref_source` enum('premarket','last-close'),",
        "\t`candles` enum('30m','1h','none') NOT NULL,",
        '\t`close` bigint,',
        '\t`filled_json` text NOT NULL,',
        '\t`shares` int NOT NULL,',
        '\t`avg` bigint,',
        '\t`cash_cents` bigint NOT NULL,',
        '\t`flag` varchar(16),',
        '\t`state_json` mediumtext NOT NULL,',
        '\t`explain_json` mediumtext NOT NULL,',
        '\t`assumed_json` text,',
        '\t`assumed_explain_json` mediumtext NOT NULL,',
        '\t`orders_json` text NOT NULL,',
        '\tCONSTRAINT `ib_sim_days_id` PRIMARY KEY(`id`),',
        '\tCONSTRAINT `ib_sim_days_sim_date_unique` UNIQUE(`sim_id`,`trade_date`)',
        ');',
      ].join('\n'),
      [
        'CREATE TABLE `ib_sim_runs` (',
        '\t`id` int AUTO_INCREMENT NOT NULL,',
        '\t`ticker` varchar(16) NOT NULL,',
        '\t`from_date` date NOT NULL,',
        '\t`to_date` date NOT NULL,',
        '\t`first_day` date NOT NULL,',
        '\t`last_day` date NOT NULL,',
        '\t`settings_json` text NOT NULL,',
        '\t`pool_cents` bigint NOT NULL,',
        '\t`cost_ppm` int NOT NULL,',
        '\t`engine_version` int NOT NULL,',
        '\t`end_value_cents` bigint NOT NULL,',
        '\t`result_cents` bigint NOT NULL,',
        '\t`cycles` int NOT NULL,',
        '\t`cycles_ended` int NOT NULL,',
        '\t`days` int NOT NULL,',
        '\t`reverse_days` int NOT NULL,',
        '\t`fees_cents` bigint NOT NULL,',
        '\t`deepest_loss_cents` bigint,',
        '\t`deepest_loss_on` date,',
        '\t`first_30m_day` date,',
        "\t`stop_reason` enum('no-funds'),",
        '\t`stopped_on` date,',
        '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
        '\tCONSTRAINT `ib_sim_runs_id` PRIMARY KEY(`id`)',
        ');',
      ].join('\n'),
      [
        'CREATE INDEX `ib_sim_days_sim_cycle_idx` ON `ib_sim_days` (`sim_id`,`cycle_seq`,`trade_date`);',
      ].join('\n'),
    ])
    expect(text).not.toMatch(/DROP|RENAME|ALTER/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[35]?.tag).toBe('0035_ib_sims')
    expect(journal.entries[35]!.when).toBeGreaterThan(journal.entries[34]!.when)
  })
})
