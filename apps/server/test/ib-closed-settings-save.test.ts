import { describe, expect, test } from 'bun:test'
import { DomainError } from '@st/core'
import { updateIbSettings } from '../src/domain/ib/runs'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const CLOSED_ON = '2026-12-08'
const MONDAY_AM = nyNow('2026-12-14', '05:00')

describe('a settings save of a closed run', () => {
  test('is refused (ib-run-closed, the route answers 409): no reverse change stored and no setting changed', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    for (const tradeDate of ['2026-12-07', CLOSED_ON]) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
    await f.repos.ibRunRepo.updateStatus(runId, 'closed', null, CLOSED_ON)
    const before = structuredClone(await f.repos.ibRunRepo.get(runId))
    const s = { ...defaultIbSettings('TQQQ', 200_000), splits: 20 as const, reverseAboveTenths: 150 }
    const saved = updateIbSettings(runId, s, 0, { repos: f.repos, now: MONDAY_AM }, 'order-day')
    await expect(saved).rejects.toBeInstanceOf(DomainError)
    await expect(saved).rejects.toMatchObject({ kind: 'ib-run-closed' })
    expect(f.ib.reverseChanges).toEqual([])
    expect(await f.repos.ibRunRepo.get(runId)).toEqual(before)
  })
})
