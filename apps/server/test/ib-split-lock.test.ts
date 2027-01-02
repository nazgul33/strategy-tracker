import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { fixDay } from '../src/domain/ib/fix-day'
import { nyNowOf } from '../src/domain/ib/order-day'
import { IB_TODAY, silence } from './ib-day-fixture'
import { HALVED, pausingSetup } from './ib-split-pass-fixture'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

type Setup = Awaited<ReturnType<typeof pausingSetup>>

/** A split of each finding that nothing has paused the run for, and what the plan under the lock answers with it. */
const FINDINGS: [string, (s: Setup) => Promise<unknown>, 'split-open' | 'split-jump' | 'split-pending' | 'split-expected'][] = [
  ['recorded', (s) => s.split(), 'split-open'],
  ['pending', async (s) => {
    s.f.pendingSplits.push({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: 0, lastTriedAtMs: 0 })
  }, 'split-pending'],
  ['due', async (s) => s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }]), 'split-expected'],
  ['jump', async (s) => { s.price.value = HALVED }, 'split-jump'],
]

describe('N4: the pause could not be written, so the check under the lock keeps the day unwritten', () => {
  test.each(FINDINGS)('%s: neither fixDayLocked nor the pass writes a part', async (name, find, blocked) => {
    // The recorded split's own price is in its new terms; the others keep the old price.
    const s = await pausingSetup({ price: name === 'recorded' || name === 'jump' ? HALVED : 100_000n })
    // No recorder, so the pass does not record the pending split itself.
    s.deps.recordSplits = undefined
    await find(s)
    s.f.repos.splitEventRepo.open = async () => { throw new Error('event down') }
    const result = await s.pass('04:30')
    expect([await s.parts(), (await s.run()).status]).toEqual([0, 'active'])
    expect(result).toMatchObject({ sent: 0, paused: 0 })

    const fixed = await fixDay(s.runId, IB_TODAY, () => 'en', { repos: s.f.repos, now: nyNowOf(s.deps) })
    expect<string | null>(fixed.outcome === 'blocked' ? fixed.plan.blocked : fixed.outcome).toBe(blocked)
    expect(await s.parts()).toBe(0)
  })
})
