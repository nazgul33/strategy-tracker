import { describe, expect, test } from 'bun:test'
import { expectedSplitOf } from '../src/domain/ib/expected-split'
import type { IbRunRow } from '../src/domain/ib/repo-types'
import type { PriceSplitRow } from '../src/domain/repo-types'
import { at } from './split-calendar-fixture'
import { setupRefusal } from './split-calendar-refusal-fixture'

const run = { id: 7 } as IbRunRow
const providerSplit = (effectiveOn: string): PriceSplitRow =>
  ({ ticker: 'T9', effectiveOn, numerator: 2, denominator: 1, source: 'provider', recordedAt: '2026-12-21 00:00:00' })

// ten entries dated 2026-12-20 (a Sunday: the plan of Monday 2026-12-21 is the first to read it), the list drops six of them
async function refusing() {
  const t = await setupRefusal()
  t.store(10, 4)
  await t.quiet(() => t.run())
  const blocked = (day: string, splits: PriceSplitRow[] = []) =>
    expectedSplitOf({ run, start: '2026-11-02' as never, entries: t.cal.rows.filter((r) => r.ticker === 'T9'), splits, corrections: [], day: day as never })
  return { t, blocked }
}

describe('an IB run on a held entry\'s ticker', () => {
  test('is blocked split-expected on the entry\'s day and later while refused reads continue', async () => {
    const { t, blocked } = await refusing()
    expect(blocked('2026-12-19')).toBeNull()
    expect(blocked('2026-12-21')).toMatchObject({ effectiveOn: '2026-12-20' })
    for (const day of ['2026-12-23', '2027-01-05', '2027-02-01']) {
      t.clock.now = at('09:15', day)
      expect((await t.quiet(() => t.run())).out).toBe('refused')
      expect(t.cal.rows.find((r) => r.ticker === 'T9')!.missed).toBe(0)
      expect(blocked(day)).toMatchObject({ effectiveOn: '2026-12-20' })
    }
  })

  test('a provider\'s split recorded near it unblocks the run', async () => {
    const { blocked } = await refusing()
    expect(blocked('2027-01-05')).not.toBeNull()
    expect(blocked('2027-01-05', [providerSplit('2026-12-21')])).toBeNull()
  })
})
