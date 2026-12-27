import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

describe('broker account reads migration', () => {
  test('the broker_account_reads migration creates the table with its cascading key and marks the accounts there are as read', async () => {
    const dir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
    const files = [...new Bun.Glob('*_broker_account_reads.sql').scanSync({ cwd: dir })]
    expect(files).toEqual(['0060_broker_account_reads.sql'])
    const stmts = (await Bun.file(dir + files[0]).text()).split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toEqual([
      [
        'CREATE TABLE `broker_account_reads` (',
        '\t`account_id` int NOT NULL,',
        '\t`last_read_at` timestamp,',
        '\t`last_tried_at` timestamp,',
        '\t`failed_at` timestamp,',
        '\t`failures` int NOT NULL DEFAULT 0,',
        '\t`failure` varchar(16),',
        '\t`told_at` timestamp,',
        '\t`told_failure` varchar(16),',
        '\tCONSTRAINT `broker_account_reads_account_id` PRIMARY KEY(`account_id`)',
        ');',
      ].join('\n'),
      'ALTER TABLE `broker_account_reads` ADD CONSTRAINT `broker_account_reads_account_id_broker_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `broker_accounts`(`id`) ON DELETE cascade ON UPDATE no action;',
      // By hand: without it the first failure after the deploy would name days that were read before it.
      'INSERT INTO `broker_account_reads` (`account_id`, `last_read_at`, `last_tried_at`) SELECT `id`, now(), now() FROM `broker_accounts` WHERE `retired_at` IS NULL;',
    ])
    const journal = JSON.parse(await Bun.file(dir + 'meta/_journal.json').text()) as { entries: { tag: string; when: number }[] }
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_broker_account_reads'))
    expect(journal.entries.filter((e) => e.tag.endsWith('_broker_account_reads'))).toHaveLength(1)
    expect(journal.entries[at]!.when).toBeGreaterThan(journal.entries[at - 1]!.when)
  })
})
