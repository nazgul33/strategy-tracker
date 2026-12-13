import { describe, test, expect } from 'bun:test'
import { fileURLToPath } from 'node:url'

// The data move of 0052 is written by hand after the generated DDL; regenerating the migration drops it, so every statement is pinned whole.

const CALLS = [
  'INSERT INTO `vision_calls` (`id`, `called_at`, `source`, `purpose`, `strategy`, `run_id`, `model`, `prompt_version`, `outcome`, `detail`, `fills`, `ms`, `image_hash`)',
  "SELECT c.id, c.created_at, 'telegram', 'read', t.strategy, c.run_id, IF(t.strategy = 'vr', 'legacy', 'unknown'), IF(t.strategy = 'vr', 'legacy', 'unknown'), 'ok', NULL, t.fills, 0, c.image_hash",
  'FROM captures c',
  'JOIN (',
  "\tSELECT 'mr' AS strategy, capture_id, COUNT(*) AS fills FROM mr_pending_fills WHERE detected_at IS NOT NULL AND capture_id IS NOT NULL GROUP BY capture_id",
  '\tUNION ALL',
  "\tSELECT 'ib', capture_id, COUNT(*) FROM ib_pending_fills WHERE detected_at IS NOT NULL GROUP BY capture_id",
  '\tUNION ALL',
  "\tSELECT 'vr', capture_id, COUNT(*) FROM vr_pending_fills GROUP BY capture_id",
  ') t ON t.capture_id = c.id',
  'ORDER BY c.id;',
].join('\n')

const LINK = [
  'UPDATE `captures` c JOIN `vision_calls` v ON v.id = c.id SET c.vision_call_id = v.id;',
].join('\n')

const MR_READS = [
  'INSERT INTO `capture_reads` (`vision_call_id`, `capture_id`, `position`, `side`, `ticker`, `shares`, `price`, `fee`, `filled_on`, `order_type`, `order_price`, `order_price_read`, `ordered_shares`, `order_time`, `disposition`, `pending_strategy`, `pending_id`, `created_at`)',
  "SELECT c.vision_call_id, p.capture_id, ROW_NUMBER() OVER (PARTITION BY p.capture_id ORDER BY p.id) - 1, COALESCE(p.detected_side, p.side), p.ticker, COALESCE(p.detected_shares, p.shares), COALESCE(p.detected_price, p.price), p.detected_fee, p.detected_filled_on, p.detected_order_type, p.detected_order_price, p.detected_order_price IS NOT NULL, p.detected_ordered_shares, p.detected_order_time, 'row', 'mr', p.id, p.created_at",
  'FROM mr_pending_fills p',
  'JOIN captures c ON c.id = p.capture_id',
  'WHERE p.detected_at IS NOT NULL',
  'ORDER BY p.id;',
].join('\n')

const IB_READS = [
  'INSERT INTO `capture_reads` (`vision_call_id`, `capture_id`, `position`, `side`, `ticker`, `shares`, `price`, `fee`, `filled_on`, `order_price`, `order_price_read`, `disposition`, `pending_strategy`, `pending_id`, `created_at`)',
  "SELECT c.vision_call_id, p.capture_id, ROW_NUMBER() OVER (PARTITION BY p.capture_id ORDER BY p.id) - 1, COALESCE(p.detected_side, p.side), r.ticker, COALESCE(p.detected_shares, p.shares), COALESCE(p.detected_price, p.price), p.detected_fee, IF(p.date_read, p.detected_filled_on, NULL), p.order_price, p.order_price IS NOT NULL, 'row', 'ib', p.id, p.created_at",
  'FROM ib_pending_fills p',
  'JOIN captures c ON c.id = p.capture_id',
  'JOIN strategy_runs r ON r.id = p.run_id',
  'WHERE p.detected_at IS NOT NULL',
  'ORDER BY p.id;',
].join('\n')

const VR_READS = [
  'INSERT INTO `capture_reads` (`vision_call_id`, `capture_id`, `position`, `side`, `ticker`, `shares`, `price`, `fee`, `filled_on`, `order_type`, `order_price`, `order_price_read`, `ordered_shares`, `order_time`, `disposition`, `pending_strategy`, `pending_id`, `legacy`, `created_at`)',
  "SELECT c.vision_call_id, p.capture_id, ROW_NUMBER() OVER (PARTITION BY p.capture_id ORDER BY p.id) - 1, p.side, r.ticker, p.shares, p.price, p.fee, IF(p.date_read, p.filled_on, NULL), p.order_type, p.order_price, p.order_price IS NOT NULL, p.ordered_shares, p.order_time, 'row', 'vr', p.id, 1, p.created_at",
  'FROM vr_pending_fills p',
  'JOIN captures c ON c.id = p.capture_id',
  'JOIN strategy_runs r ON r.id = p.run_id',
  'ORDER BY p.id;',
].join('\n')

const MR_REVIEWS = [
  'INSERT INTO `vision_reviews` (`read_id`, `capture_id`, `run_id`, `outcome`, `final_side`, `final_shares`, `final_price`, `final_filled_on`, `final_fee`, `final_order_price`, `fee_overridden`, `decided_at`)',
  "SELECT r.id, v.capture_id, v.run_id, v.outcome, v.final_side, v.final_shares, v.final_price, v.final_filled_on, v.final_fee, IF(v.outcome = 'confirmed', r.order_price, NULL), v.fee_overridden, v.created_at",
  'FROM mr_vision_reviews v',
  "JOIN capture_reads r ON r.pending_strategy = 'mr' AND r.pending_id = v.pending_fill_id",
  'ORDER BY v.id;',
].join('\n')

const IB_REVIEWS = [
  'INSERT INTO `vision_reviews` (`read_id`, `capture_id`, `run_id`, `outcome`, `final_side`, `final_shares`, `final_price`, `final_filled_on`, `final_fee`, `final_order_price`, `fee_overridden`, `decided_at`)',
  "SELECT r.id, v.capture_id, v.run_id, v.outcome, v.final_side, v.final_shares, v.final_price, v.final_filled_on, v.final_fee, IF(v.outcome = 'confirmed', r.order_price, NULL), v.fee_overridden, v.created_at",
  'FROM ib_vision_reviews v',
  "JOIN capture_reads r ON r.pending_strategy = 'ib' AND r.pending_id = v.pending_fill_id",
  'ORDER BY v.id;',
].join('\n')

const THE_MOVE = [CALLS, LINK, MR_READS, IB_READS, VR_READS, MR_REVIEWS, IB_REVIEWS]

describe('shared vision records migration', () => {
  const migrationsDir = fileURLToPath(new URL('../db/migrations/', import.meta.url))

  async function statements() {
    const files = [...new Bun.Glob('0052_*.sql').scanSync({ cwd: migrationsDir })]
    expect(files).toHaveLength(1)
    const text = await Bun.file(migrationsDir + files[0]).text()
    return { text, stmts: text.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s !== '') }
  }

  test('0052 creates the three tables', async () => {
    const { stmts } = await statements()
    const creates = stmts.filter((s) => s.startsWith('CREATE TABLE'))
    expect(creates.map((s) => /`(\w+)`/.exec(s)![1])).toEqual(['capture_reads', 'vision_calls', 'vision_reviews'])
    const reads = creates[0]!
    for (const col of ['`vision_call_id` int NOT NULL', '`capture_id` int,', '`filled_on` date,', '`order_price_read` boolean NOT NULL', '`cites` json,', '`legacy` boolean NOT NULL DEFAULT false', '`sample_expected` boolean NOT NULL DEFAULT false']) expect(reads).toContain(col)
    expect(reads).toContain("`disposition` enum('row','duplicate','copy','conflict','set-aside','other-ticker','invalid') NOT NULL")
    expect(reads).toContain('CONSTRAINT `capture_reads_pending_unique` UNIQUE(`pending_strategy`,`pending_id`)')
    expect(creates[1]).toContain("`outcome` enum('ok','empty','unparseable','incompatible','http','timeout','not-configured') NOT NULL")
    expect(creates[1]).toContain('`prompt_version` char(12) NOT NULL')
    expect(creates[2]).toContain("`outcome` enum('confirmed','rejected') NOT NULL")
    expect(creates[2]).toContain('`final_order_price` bigint,')
  })

  test('0052 adds the three capture columns', async () => {
    const { stmts } = await statements()
    expect(stmts.filter((s) => s.startsWith('ALTER TABLE `captures`'))).toEqual([
      'ALTER TABLE `captures` ADD `vision_call_id` int;',
      'ALTER TABLE `captures` ADD `masked` boolean DEFAULT false NOT NULL;',
      'ALTER TABLE `captures` ADD `sample_marked_at` timestamp;',
    ])
  })

  test('0052 ends with the hand-written data move, which regenerating the migration would drop', async () => {
    const { stmts } = await statements()
    expect(stmts.slice(-THE_MOVE.length)).toEqual(THE_MOVE)
  })

  test('0052 drops and renames nothing: the old tables and columns stay until the later migration, and the move needs no helper column', async () => {
    const { text, stmts } = await statements()
    expect(text).not.toMatch(/DROP|RENAME|TRUNCATE|DELETE FROM/i)
    expect(text).not.toContain('migrate_capture_id')
    // No DDL after the last index: the whole data move is inserts and one update, so it commits together.
    expect(stmts.slice(-THE_MOVE.length).every((q) => /^(INSERT|UPDATE) /.test(q))).toBe(true)
  })

  test('0052 sits after 0051 in the journal', async () => {
    const journal = (await Bun.file(`${migrationsDir}meta/_journal.json`).json()) as { entries: { when: number; tag: string }[] }
    expect(journal.entries[52]?.tag).toMatch(/^0052_/)
    expect(journal.entries[52]!.when).toBeGreaterThan(journal.entries[51]!.when)
  })
})
