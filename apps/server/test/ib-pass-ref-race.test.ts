import { expect, test } from 'bun:test'
import { withRunLock } from '../src/domain/run-lock'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, ibDaySetup, silence } from './ib-day-fixture'

test('a reference price stored between the pass\'s look at the run and its lock is in the plan: the morning row is final', async () => {
  const restore = silence()
  try {
    // No price is fetched by the pass itself, so only the stored row can make its plan final.
    const s = await ibDaySetup({}, { premarket: 'absent' })
    s.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`)
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const held = withRunLock(s.runId, () => gate)
    const pass = runIbMorning(s.deps, { kind: 'early' })
    await new Promise((r) => setTimeout(r, 30)) // the pass is at the lock; nothing is logged yet
    expect(s.f.ib.logs).toEqual([])
    // What the candle job's reference step does meanwhile: it stores the price (and, with nothing sent, sends nothing).
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    release()
    await held
    expect(await pass).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ provisional: false, ref: { price: '101000', source: 'premarket' } })
  } finally {
    restore()
  }
})
