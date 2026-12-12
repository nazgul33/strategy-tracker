import { describe, expect, test } from 'bun:test'
import { loadDashboard } from '../src/domain/dashboard'
import { runMorningPipeline } from '../src/pipeline/day'
import { vrOrdersBlocks, vrStatusBlocks } from '../src/wire/vr-status'
import { buy, cycle1, setup } from './vr-day-fixture'

const answerRun = (f: Awaited<ReturnType<typeof setup>>['f'], runId: number) => f.runSplits.runSplitRepo.insert({
  runId, ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 4, denominator: 1, kind: 'confirmed', sharesAfter: 400, cashInLieuCents: 250, sharesBefore: 100, stateBefore: null,
})

describe('the VR books through an answer, in the jobs and messages', () => {
  test('the morning job opens cycle 1 from the shares and the Pool the answer sets', async () => {
    const { f, deps, vrId } = await setup()
    await buy(f, vrId, 100, 500_000n, '2026-11-24')
    await answerRun(f, vrId)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles[0]).toMatchObject({ openShares: 400, openPoolCents: 500_000 + 250, buyLot: 6, sellLot: 4 })
  })

  test('without an answer the job is as before', async () => {
    const { f, deps, vrId } = await setup()
    await buy(f, vrId, 100, 500_000n, '2026-11-24')
    await runMorningPipeline(deps)
    expect(f.vr.cycles[0]).toMatchObject({ openShares: 100, openPoolCents: 500_000 })
  })

  test('/status shows the shares and the Pool through the answer; /orders the ladder in the new lots', async () => {
    const { f, vrId } = await setup()
    await buy(f, vrId, 100, 500_000n, '2026-11-24')
    await f.repos.vrCycleRepo.open(cycle1(vrId), null)
    await answerRun(f, vrId)
    const [status] = await vrStatusBlocks(f.repos, 'en')
    expect(status).toContain('Shares: 400  Pool: $5002.50')
    const [orders] = await vrOrdersBlocks(f.repos, 'en', '2026-12-07')
    expect(orders).toContain('Sell 25 rungs, 4 sh each:')
  })

  test('the dashboard’s VR shares and Pool read through the answer', async () => {
    const { f, vrId } = await setup()
    await buy(f, vrId, 100, 500_000n, '2026-11-24')
    await answerRun(f, vrId)
    const d = await loadDashboard({ repos: f.repos, today: '2026-12-07', expectedClose: '2026-12-04', ibAssumeBefore: '2026-12-08' })
    expect(d.groups[1].runs[0]).toMatchObject({ shares: 400, cashCents: 500_000 + 250 })
  })
})
