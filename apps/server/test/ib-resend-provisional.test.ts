import { describe, expect, test } from 'bun:test'
import type { NyNow } from '../src/domain/ib/order-day'
import { resendIfChanged } from '../src/domain/ib/resend'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibRunInput, seedCloses } from './ib-day-fixture'

const TUE_10H: NyNow = { today: IB_TODAY, time: '10:00' }

/** A run on TQQQ since Monday 2026-12-07 whose close is stored and whose Tuesday has no reference price: the plan is provisional. */
async function setup() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  const deps = { repos: f.repos, now: TUE_10H }
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  return { f, runId, deps, run }
}

describe('resendIfChanged with sendProvisional', () => {
  test('sendProvisional sends a provisional plan: a resend row with provisional: true', async () => {
    const s = await setup()
    const res = (await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: true }))!
    expect(res.plan).toMatchObject({ provisional: true, blocked: null })
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['resend', IB_TODAY]])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ provisional: true })
    expect(res.chunks.join('\n')).toContain('They become final once a pre-market price is stored for the day.')
  })

  test('without sendProvisional a provisional plan answers null and writes nothing', async () => {
    const s = await setup()
    expect(await resendIfChanged(await s.run(), 'en', s.deps)).toBeNull()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: false })).toBeNull()
    expect(s.f.ib.logs).toEqual([])
  })

  test('sendProvisional with orders equal to the last sent ones answers null', async () => {
    const s = await setup()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: true })).not.toBeNull()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: true })).toBeNull()
    expect(s.f.ib.logs).toHaveLength(1)
  })
})
