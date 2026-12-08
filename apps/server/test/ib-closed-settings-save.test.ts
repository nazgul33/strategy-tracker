import { describe, expect, test } from 'bun:test'
import { updateIbSettings } from '../src/domain/ib/runs'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'

const CLOSED_ON = '2026-12-08'
const MONDAY_AM = { today: '2026-12-14', time: '05:00' }

describe('a settings save of a closed run', () => {
  test('is dated as of the run\'s close (the morning after it), never the clock\'s order day', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    for (const tradeDate of ['2026-12-07', CLOSED_ON]) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
    await f.repos.ibRunRepo.updateStatus(runId, 'closed', null, CLOSED_ON)
    const s = { ...defaultIbSettings('TQQQ', 200_000), splits: 20 as const, reverseAboveTenths: 150 }
    const saved = await updateIbSettings(runId, s, 0, { repos: f.repos, now: MONDAY_AM }, 'order-day')
    expect(saved?.changeOn).toBe('2026-12-09')
    expect(f.ib.reverseChanges.map((r) => r.effectiveOn)).toEqual(['2026-12-09'])
  })
})
