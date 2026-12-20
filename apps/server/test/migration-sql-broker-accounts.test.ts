import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('broker accounts migration', () => {
  test('the broker_accounts migration creates the two tables and nothing else', async () => {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const files = [...new Bun.Glob('*_broker_accounts.sql').scanSync({ cwd: dir })]
    expect(files).toHaveLength(1)
    const stmts = (await Bun.file(dir + files[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
    [
      'CREATE TABLE `broker_accounts` (',
      '\t`id` int AUTO_INCREMENT NOT NULL,',
      '\t`nickname` varchar(64) NOT NULL,',
      '\t`platform` varchar(16) NOT NULL,',
      '\t`account_last4` char(4) NOT NULL,',
      '\t`secrets_enc` text NOT NULL,',
      '\t`settings_json` text NOT NULL,',
      '\t`token_enc` text,',
      '\t`token_expires_at` timestamp,',
      '\t`last_check_json` text,',
      '\t`last_check_at` timestamp,',
      '\t`created_at` timestamp NOT NULL DEFAULT (now()),',
      '\t`updated_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `broker_accounts_id` PRIMARY KEY(`id`),',
      '\tCONSTRAINT `broker_accounts_nickname_unique` UNIQUE(`nickname`)',
      ');',
    ].join('\n'),
    [
      'CREATE TABLE `broker_symbols` (',
      '\t`platform` varchar(16) NOT NULL,',
      '\t`ticker` varchar(16) NOT NULL,',
      '\t`order_exchange` varchar(8) NOT NULL,',
      '\t`price_exchange` varchar(8) NOT NULL,',
      '\t`resolved_at` timestamp NOT NULL DEFAULT (now()),',
      '\tCONSTRAINT `broker_symbols_platform_ticker_pk` PRIMARY KEY(`platform`,`ticker`)',
      ');',
    ].join('\n'),
    ])
    const journal = JSON.parse(await Bun.file(dir + 'meta/_journal.json').text()) as { entries: { tag: string; when: number }[] }
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_broker_accounts'))
    expect(journal.entries.filter((e) => e.tag.endsWith('_broker_accounts'))).toHaveLength(1)
    expect(at).toBeGreaterThan(0)
    expect(journal.entries[at]!.when).toBeGreaterThan(journal.entries[at - 1]!.when)
  })
})
