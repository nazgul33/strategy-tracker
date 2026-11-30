import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

// The `draft = 0` backfill in 0007 is a hand-edit on top of what drizzle-kit
// generates, and the plan's number-one failure mode: without it every sim the
// operator saved before this migration hides behind the drafts UI. Regenerating
// 0007 drops the chunk, so this assertion must be visible on a plain `bun test` —
// db.test.ts replays it against a real database, but that block self-skips
// without TEST_DATABASE_URL.
describe('migration 0007 SQL', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('backfills draft = 0 for rows that existed before the migration', async () => {
    const [file] = [...new Bun.Glob('0007_*.sql').scanSync({ cwd: migrationsDir })].sort()
    expect(file).toBeDefined()
    const text = await Bun.file(migrationsDir + file).text()
    const backfill = text.split('--> statement-breakpoint').map((c) => c.trim()).find((c) => /UPDATE\s+`sim_runs`\s+SET\s+`draft`\s*=\s*0/.test(c))
    expect(backfill).toBeDefined()
  })
})

describe('migration indexes', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('the orders and sim sweep indexes exist', async () => {
    const files = [...new Bun.Glob('*.sql').scanSync({ cwd: migrationsDir })].sort()
    const all = (await Promise.all(files.map((f) => Bun.file(migrationsDir + f).text()))).join('\n')
    const want = [
      /CREATE INDEX `orders_run_trade_date_idx` ON `orders` \(`run_id`,`trade_date`\)/,
      /CREATE INDEX `orders_trade_date_idx` ON `orders` \(`trade_date`\)/,
      /CREATE INDEX `sim_runs_draft_created_idx` ON `sim_runs` \(`draft`,`created_at`\)/,
      /CREATE INDEX `sim_days_sim_run_trade_idx` ON `sim_days` \(`sim_run_id`,`trade_date`\)/,
      /DROP INDEX `sim_days_sim_run_idx` ON `sim_days`/,
    ]
    for (const re of want) expect(all).toMatch(re)
  })
})

// The backfill in 0010 is hand-appended, like 0007's: regenerating the migration drops it,
// and without it the first digest after deploy names every order that ever went stale.
describe('migration 0010 SQL', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('there is exactly one 0010 migration', () => {
    expect([...new Bun.Glob('0010_*.sql').scanSync({ cwd: migrationsDir })]).toHaveLength(1)
  })

  test('marks every already-stale order as reported, after the column exists', async () => {
    const [file] = [...new Bun.Glob('0010_*.sql').scanSync({ cwd: migrationsDir })].sort()
    expect(file).toBeDefined()
    const chunks = (await Bun.file(migrationsDir + file).text()).split('--> statement-breakpoint').map((c) => c.trim())
    const add = chunks.findIndex((c) => /ALTER TABLE `orders` ADD `reported_at` timestamp;/.test(c))
    const backfill = chunks.findIndex((c) => /UPDATE\s+`orders`\s+SET\s+`reported_at`\s*=\s*NOW\(\)\s+WHERE\s+`status`\s*=\s*'stale'/.test(c))
    expect(add).toBeGreaterThan(-1)
    expect(backfill).toBeGreaterThan(add)
  })
})

describe('mr split migrations', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
  const TABLES = ['pool_edits', 'buckets', 'orders', 'fills', 'ledger', 'pending_fills', 'fill_corrections', 'vision_reviews', 'sim_runs', 'sim_days']
  const INDEXES = [
    ['mr_orders', 'orders_run_trade_date_idx'],
    ['mr_orders', 'orders_trade_date_idx'],
    ['mr_vision_reviews', 'vision_reviews_pending_fill_unique'],
    ['mr_vision_reviews', 'vision_reviews_capture_idx'],
    ['mr_fill_corrections', 'fill_corrections_fill_idx'],
    ['mr_sim_runs', 'sim_runs_draft_created_idx'],
    ['mr_sim_days', 'sim_days_sim_run_trade_idx'],
  ] as const
  const MOVED = ['pool_cents', 'buy_gap_ppm', 'sell_gap_ppm', 'cut_loss_ppm', 'state_json']
  const NEW_TAGS = ['0013_mr_rename_tables', '0014_mr_runs', '0015_strategy_runs_trim']
  const COPY_STATEMENT = `INSERT INTO \`mr_runs\` (\`run_id\`, \`pool_cents\`, \`buy_gap_ppm\`, \`sell_gap_ppm\`, \`cut_loss_ppm\`, \`state_json\`)
SELECT \`id\`, \`pool_cents\`, \`buy_gap_ppm\`, \`sell_gap_ppm\`, \`cut_loss_ppm\`, \`state_json\` FROM \`strategy_runs\`
ON DUPLICATE KEY UPDATE \`pool_cents\` = VALUES(\`pool_cents\`), \`buy_gap_ppm\` = VALUES(\`buy_gap_ppm\`), \`sell_gap_ppm\` = VALUES(\`sell_gap_ppm\`), \`cut_loss_ppm\` = VALUES(\`cut_loss_ppm\`), \`state_json\` = VALUES(\`state_json\`);`

  const statements = async (tag: string) =>
    (await Bun.file(`${migrationsDir}${tag}.sql`).text()).split('--> statement-breakpoint').map((c) => c.trim())

  test('journal timestamps strictly increase', async () => {
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    journal.entries.forEach((e, i) => {
      if (i > 0) expect(e.when).toBeGreaterThan(journal.entries[i - 1]!.when)
    })
    expect(journal.entries.slice(13, 16).map((e) => e.tag)).toEqual(NEW_TAGS)
  })

  test('0013 renames ten tables in one statement, then seven indexes', async () => {
    const chunks = await statements('0013_mr_rename_tables')
    expect(chunks).toHaveLength(8)
    expect(chunks[0]!.startsWith('RENAME TABLE IF EXISTS')).toBe(true)
    for (const t of TABLES) expect(chunks[0]).toContain(`\`${t}\` TO \`mr_${t}\``)
    expect(chunks[0]!.split('` TO `')).toHaveLength(TABLES.length + 1)
    INDEXES.forEach(([table, old], i) => {
      expect(chunks[i + 1]).toBe(`ALTER TABLE \`${table}\` RENAME INDEX IF EXISTS \`${old}\` TO \`mr_${old}\`;`)
    })
  })

  test('0014 creates mr_runs and copies with an upsert', async () => {
    const chunks = await statements('0014_mr_runs')
    expect(chunks).toHaveLength(2)
    expect(chunks[0]!.startsWith('CREATE TABLE IF NOT EXISTS `mr_runs`')).toBe(true)
    expect(chunks[1]!.startsWith('INSERT INTO `mr_runs`')).toBe(true)
    expect(chunks[1]).toContain('FROM `strategy_runs`')
    const normalise = (s: string) => s.replace(/\s+/g, ' ').trim()
    expect(normalise(chunks[1]!)).toBe(normalise(COPY_STATEMENT))
  })

  test('0015 drops the five moved columns in one statement', async () => {
    const chunks = await statements('0015_strategy_runs_trim')
    expect(chunks).toHaveLength(1)
    expect(chunks[0]!.startsWith('ALTER TABLE `strategy_runs`')).toBe(true)
    for (const c of MOVED) expect(chunks[0]).toContain(`DROP COLUMN IF EXISTS \`${c}\``)
    expect(chunks[0]!.match(/DROP COLUMN/g)).toHaveLength(MOVED.length)
  })

  test('no new file both copies into mr_runs and drops a column', async () => {
    for (const tag of NEW_TAGS) {
      const text = await Bun.file(`${migrationsDir}${tag}.sql`).text()
      expect(/INSERT\s+(IGNORE\s+)?INTO\s+`mr_runs`/.test(text) && /DROP\s+COLUMN/i.test(text)).toBe(false)
    }
  })
})

describe('vr tables migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('the VR tables migration creates four tables and touches no other table', async () => {
    const files = [...new Bun.Glob('0016_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toHaveLength(1)
    const text = await Bun.file(migrationsDir + files[0]).text()
    for (const t of ['vr_runs', 'vr_cycles', 'vr_fills', 'vr_cash_moves']) expect(text).toContain(`CREATE TABLE \`${t}\``)
    expect(text.match(/CREATE TABLE/g)).toHaveLength(4)
    expect(text).not.toMatch(/ALTER TABLE|DROP|RENAME/i)
    for (const m of text.matchAll(/(?:CREATE TABLE|ON) `(\w+)`/g)) expect(m[1]!.startsWith('vr_')).toBe(true)
  })
})

describe('vr capture migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('the VR capture migration creates two tables and touches no other table', async () => {
    const files = [...new Bun.Glob('0017_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toHaveLength(1)
    const text = await Bun.file(migrationsDir + files[0]).text()
    for (const t of ['vr_pending_fills', 'capture_choices']) expect(text).toContain(`CREATE TABLE \`${t}\``)
    expect(text.match(/CREATE TABLE/g)).toHaveLength(2)
    expect(text).not.toMatch(/ALTER TABLE|DROP|RENAME/i)
    for (const m of text.matchAll(/(?:CREATE TABLE|ON) `(\w+)`/g)) expect(['vr_pending_fills', 'capture_choices']).toContain(m[1]!)
  })
})

describe('vr order price migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0018 adds a nullable order_price to vr_fills and vr_pending_fills and nothing else', async () => {
    const files = [...new Bun.Glob('0018_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0018_vr_order_price.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '').sort()
    expect(stmts).toEqual(['ALTER TABLE `vr_fills` ADD `order_price` bigint;', 'ALTER TABLE `vr_pending_fills` ADD `order_price` bigint;'])
    expect(text).not.toMatch(/DROP|RENAME|MODIFY|CREATE/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[18]?.tag).toBe('0018_vr_order_price')
    expect(journal.entries[18]!.when).toBeGreaterThan(journal.entries[17]!.when)
  })
})

describe('ib tables migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('the IB tables migration creates seven tables and touches no other table', async () => {
    const files = [...new Bun.Glob('0019_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0019_ib_tables.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const tables = ['ib_runs', 'ib_cycles', 'ib_holds', 'ib_fills', 'ib_corrections', 'ib_reference_prices', 'ib_day_logs']
    for (const t of tables) expect(text).toContain(`CREATE TABLE \`${t}\``)
    expect(text.match(/CREATE TABLE/g)).toHaveLength(7)
    expect(text).not.toMatch(/ALTER TABLE|DROP|RENAME/i)
    for (const m of text.matchAll(/(?:CREATE TABLE|ON) `(\w+)`/g)) expect(tables).toContain(m[1]!)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[19]?.tag).toBe('0019_ib_tables')
    expect(journal.entries[19]!.when).toBeGreaterThan(journal.entries[18]!.when)
  })
})

describe('capture choices queue migrations', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))
  const statements = (text: string) => text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
  const journalOf = async () => (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }

  test('0020 empties capture_choices before it drops the question columns', async () => {
    const files = [...new Bun.Glob('0020_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0020_capture_choices_trim.sql'])
    const stmts = statements(await Bun.file(migrationsDir + files[0]).text())
    expect(stmts[0]).toBe('DELETE FROM `capture_choices`;')
    const rest = stmts.slice(1)
    for (const s of rest) expect(s).toStartWith('ALTER TABLE `capture_choices`')
    const text = rest.join('\n')
    for (const c of ['ticker', 'mr_run_id', 'vr_run_id', 'fills_json']) expect(text).toContain(`DROP COLUMN \`${c}\``)
    expect(rest.filter((s) => s.includes('DROP COLUMN'))).toHaveLength(4)
    expect(text).toContain("MODIFY COLUMN `answer` enum('mr','vr','cancel','pinned')")
    expect(rest).toHaveLength(5)
    const journal = await journalOf()
    expect(journal.entries[20]?.tag).toBe('0020_capture_choices_trim')
    expect(journal.entries[20]!.when).toBeGreaterThan(journal.entries[19]!.when)
  })

  test('0021 adds message_id, pinned_run_id and asked_at to capture_choices and nothing else', async () => {
    const files = [...new Bun.Glob('0021_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0021_capture_choices_queue.sql'])
    const stmts = statements(await Bun.file(migrationsDir + files[0]).text())
    expect(stmts).toHaveLength(3)
    for (const c of ['message_id', 'pinned_run_id', 'asked_at']) {
      expect(stmts.filter((s) => s.startsWith('ALTER TABLE `capture_choices` ADD `' + c + '` '))).toHaveLength(1)
    }
    expect(stmts.join('\n')).not.toMatch(/DROP|RENAME|MODIFY|CREATE|NOT NULL/i)
    const journal = await journalOf()
    expect(journal.entries[21]?.tag).toBe('0021_capture_choices_queue')
    expect(journal.entries[21]!.when).toBeGreaterThan(journal.entries[20]!.when)
  })
})

describe('price splits migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0022 creates price_splits and touches no other table', async () => {
    const files = [...new Bun.Glob('0022_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0022_price_splits.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    expect(text).toContain('CREATE TABLE `price_splits`')
    expect(text.match(/CREATE TABLE/g)).toHaveLength(1)
    expect(text).not.toMatch(/ALTER TABLE|DROP|RENAME/i)
    expect(text).toContain('PRIMARY KEY(`ticker`,`effective_on`)')
    expect(text).toContain("`source` enum('provider','owner') NOT NULL")
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[22]?.tag).toBe('0022_price_splits')
    expect(journal.entries[22]!.when).toBeGreaterThan(journal.entries[21]!.when)
  })
})

// The UPDATE in 0023 is hand-appended: regenerating the migration drops it, and without it every run that
// exists before the upgrade keeps assume_from null and never assumes a fill.
describe('ib assumed fills migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0023 adds settled days, the fill columns and assume_from, and ends by setting assume_from on existing runs', async () => {
    const files = [...new Bun.Glob('0023_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0023_ib_assumed_fills.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts).toHaveLength(5)
    expect(stmts[0]).toStartWith('CREATE TABLE `ib_settled_days`')
    expect(stmts[0]).toContain('PRIMARY KEY(`run_id`,`trade_date`)')
    expect(stmts[0]).toContain("`how` enum('assumed','manual','capture','fill') NOT NULL")
    expect(text.match(/CREATE TABLE/g)).toHaveLength(1)
    expect(stmts.slice(1, 4).sort()).toEqual([
      'ALTER TABLE `ib_fills` ADD `order_price` bigint;',
      "ALTER TABLE `ib_fills` MODIFY COLUMN `source` enum('manual','capture','assumed') NOT NULL;",
      'ALTER TABLE `ib_runs` ADD `assume_from` date;',
    ])
    expect(text).not.toMatch(/DROP|RENAME/i)
    // The database runs on UTC and the first assumed day is New York's tomorrow: CURDATE() would be two New York days ahead between 19:00 and midnight.
    expect(stmts.at(-1)).toBe('UPDATE `ib_runs` SET `assume_from` = DATE_ADD(DATE(DATE_SUB(UTC_TIMESTAMP(), INTERVAL 4 HOUR)), INTERVAL 1 DAY);')
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[23]?.tag).toBe('0023_ib_assumed_fills')
    expect(journal.entries[23]!.when).toBeGreaterThan(journal.entries[22]!.when)
  })
})

// The state and the explanation of a log row grow with the open assumed days; a TEXT column holds 65,535 bytes.
describe('ib day logs mediumtext migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  test('0024 widens state_json and explain_json of ib_day_logs and does nothing else', async () => {
    const files = [...new Bun.Glob('0024_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toEqual(['0024_ib_day_logs_mediumtext.sql'])
    const text = await Bun.file(migrationsDir + files[0]).text()
    const stmts = text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '')
    expect(stmts.sort()).toEqual([
      'ALTER TABLE `ib_day_logs` MODIFY COLUMN `explain_json` mediumtext NOT NULL;',
      'ALTER TABLE `ib_day_logs` MODIFY COLUMN `state_json` mediumtext NOT NULL;',
    ])
    expect(text).not.toMatch(/DROP|RENAME/i)
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[24]?.tag).toBe('0024_ib_day_logs_mediumtext')
    expect(journal.entries[24]!.when).toBeGreaterThan(journal.entries[23]!.when)
  })
})
