import { describe, test, expect } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { orderDto } from '../src/domain/ib/order-wire'
import { checkIbSettings } from '../src/domain/ib/settings-check'
import { IbBadInput, patchIbSettings } from '../src/domain/ib/runs'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import { makeFakes } from './http-fakes'
import { order } from './ib-assumed-fixture'
import { ibFill, ibRunInput, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'
import { insertLogRow, insertSentDay } from './ib-plan-fixture'

const AM = nyNow('2026-12-08', '05:00')
const base = (over: Partial<IbSettings> = {}): IbSettings => ({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ...over })

// N 20, pool 200_000 (100.00 a split): 175 shares at 10.00 are T 17.5, second-half with the default 19.0, reverse above 17.4.
async function setup(o: { shares?: number; reverse?: number; status?: 'paused' } = {}) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-07'), ...(o.reverse === undefined ? {} : { reverseAboveTenths: o.reverse }) })
  await ibFill(f, runId, 'buy', o.shares ?? 175, 100_000n, '2026-12-07')
  await seedCloses(f, 'TQQQ', [['2026-12-07', 100_000n]])
  if (o.status !== undefined) await f.repos.ibRunRepo.updateStatus(runId, o.status, null)
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const check = async (s: IbSettings, costPpm = 0, now = AM) => checkIbSettings(await run(), s, costPpm, { repos: f.repos, now })
  const snapshot = async () => JSON.stringify([await run(), f.ib.reverseChanges, f.ib.cycles, f.ib.logs])
  return { f, runId, run, check, snapshot }
}

describe('checkIbSettings', () => {
  test('174 -> enters; 175 -> null (T is not above 17.5)', async () => {
    const s = await setup()
    expect(await s.check(base({ reverseAboveTenths: 174 }))).toEqual({ flip: 'enters', deferrable: true, date: '2026-12-08', closeFixed: false, t: '17.500', reverseDay: 1, aboveTenths: 174 })
    expect(await s.check(base({ reverseAboveTenths: 175 }))).toEqual({ flip: null, deferrable: false, date: '2026-12-08', closeFixed: false, t: '17.500', reverseDay: 0, aboveTenths: 175 })
  })

  test('the reverse choice is offered in the evening, when the next day has no price yet', async () => {
    const s = await setup()
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n]])
    expect(await s.check(base({ reverseAboveTenths: 174 }), 0, nyNow('2026-12-07', '20:00'))).toMatchObject({ flip: 'enters', date: '2026-12-08' })
    expect(s.f.ib.refs).toEqual([])
  })

  test('a body without the key checks the run\'s value; no change means no flip', async () => {
    const s = await setup({ reverse: 174 })
    expect(await s.check(base())).toMatchObject({ flip: null, reverseDay: 1, aboveTenths: 174 })
  })

  test('a run in reverse at 174, the check with null -> leaves (the run never enters reverse that morning)', async () => {
    const s = await setup({ reverse: 174 })
    expect(await s.check(base({ reverseAboveTenths: null }))).toEqual({ flip: 'leaves', deferrable: true, date: '2026-12-08', closeFixed: false, t: '17.500', reverseDay: 0, aboveTenths: 190 })
  })

  test('a value that does not fit the latest cycle\'s splits or the saved ones is refused', async () => {
    const s = await setup()
    await expect(s.check(base({ reverseAboveTenths: 200 }))).rejects.toBeInstanceOf(IbBadInput)
    await expect(s.check(base({ splits: 40, reverseAboveTenths: 300 }))).rejects.toMatchObject({ field: 'reverseAboveTenths' })
  })

  test('a paused run, a plan blocked by an expected split, a plan waiting to be settled: flip null', async () => {
    const paused = await setup({ status: 'paused' })
    expect(await paused.check(base({ reverseAboveTenths: 174 }))).toMatchObject({ flip: null, date: '2026-12-08', aboveTenths: 174 })

    const split = await setup()
    split.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-08' }])
    expect(await split.check(base({ reverseAboveTenths: 174 }))).toMatchObject({ flip: null })

    // The cycle looks ended on a split that is only assumed: no cycle is opened on an assumption, so the plan waits to be settled.
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-01'))
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [])
    await ibFill(f, runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await ibFill(f, runId, 'sell', 20, 600_000n, '2026-12-04')
    const now = nyNow('2026-12-07', '05:00')
    expect((await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, '2026-12-07')).waiting).toBe(true)
    expect(await checkIbSettings((await f.repos.ibRunRepo.get(runId))!, base({ reverseAboveTenths: 174 }), 0, { repos: f.repos, now }))
      .toMatchObject({ flip: null, date: '2026-12-07' })
  })

  test('a fee-rate change alone is checked too: a fee tips T above the threshold through the fee of the assumed buy', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-01'))
    await ibFill(f, runId, 'buy', 150, 100_000n, '2026-12-03')
    await seedCloses(f, 'TQQQ', [['2026-12-07', 100_000n]])
    // The orders sent for 12-07: a 40-share LOC buy at 10.00 that the 10.00 close fills, so the day is assumed (not settled): cash 500.00 - 400.00 = 100.00.
    await insertLogRow(f.repos, {
      runId, tradeDate: '2026-12-07', kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1 }),
      ordersJson: JSON.stringify([orderDto(order('buy', 'loc', 'main', 100_000n, 40))]),
    })
    const check = async (costPpm: number) => checkIbSettings((await f.repos.ibRunRepo.get(runId))!, base(), costPpm, { repos: f.repos, now: AM })
    expect(await check(0)).toMatchObject({ flip: null, reverseDay: 0 })
    expect(await check(700)).toMatchObject({ flip: 'enters', deferrable: false, reverseDay: 1, aboveTenths: 190 })
    expect((await f.repos.ibRunRepo.get(runId))!.costPpm).toBe(0)
    expect(f.ib.cycles[0]!.costPpm).toBe(0)
  })

  test('a check without a fee rate previews the latest cycle at its own rate, as the save leaves it', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-01'))
    await ibFill(f, runId, 'buy', 150, 100_000n, '2026-12-03')
    await seedCloses(f, 'TQQQ', [['2026-12-07', 100_000n]])
    await insertLogRow(f.repos, {
      runId, tradeDate: '2026-12-07', kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1 }),
      ordersJson: JSON.stringify([orderDto(order('buy', 'loc', 'main', 100_000n, 40))]),
    })
    f.ib.cycles[0]!.costPpm = 700
    const run = (await f.repos.ibRunRepo.get(runId))!
    expect(run.costPpm).toBe(0)
    // the cycle's own 700 already makes the day reverse: a save with no fee rate leaves it so, one that writes 0 leaves reverse mode
    expect(await checkIbSettings(run, base(), undefined, { repos: f.repos, now: AM })).toMatchObject({ flip: null, reverseDay: 1 })
    expect(await checkIbSettings(run, base(), 0, { repos: f.repos, now: AM })).toMatchObject({ flip: 'leaves' })
    expect(f.ib.cycles[0]!.costPpm).toBe(700)
  })

  test('deferrable: a fee-only flip is false even with a threshold in the body that is not what flips it; a threshold-only flip is true', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-01'))
    await ibFill(f, runId, 'buy', 150, 100_000n, '2026-12-03')
    await seedCloses(f, 'TQQQ', [['2026-12-07', 100_000n]])
    await insertLogRow(f.repos, {
      runId, tradeDate: '2026-12-07', kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1 }),
      ordersJson: JSON.stringify([orderDto(order('buy', 'loc', 'main', 100_000n, 40))]),
    })
    const check = async (s: IbSettings, costPpm: number) => checkIbSettings((await f.repos.ibRunRepo.get(runId))!, s, costPpm, { repos: f.repos, now: AM })
    // The fee tips T above the threshold (see the test above): the threshold carried along (190, the default) changes nothing.
    expect(await check(base({ reverseAboveTenths: 190 }), 700)).toMatchObject({ flip: 'enters', deferrable: false })
    expect(await check(base({ reverseAboveTenths: null }), 700)).toMatchObject({ flip: 'enters', deferrable: false })
    // T is 19.0 with the assumed buy counted: a threshold of 100 (T above 10.0) flips with no fee at all, and dating it tomorrow avoids that.
    expect(await check(base({ reverseAboveTenths: 100 }), 0)).toMatchObject({ flip: 'enters', deferrable: true })
  })

  test('a box flip: deferrable true; the wording is the modal\'s (no new field)', async () => {
    const s = await setup({ shares: 100 })
    await seedCloses(s.f, 'TQQQ', [['2026-12-07', 84_000n]])
    const res = await s.check(base({ reverseOnPrice: true }))
    expect(res).toEqual({ flip: 'enters', deferrable: true, date: '2026-12-08', closeFixed: false, t: '10.000', reverseDay: 1, aboveTenths: 190 })
    expect(Object.keys(res).sort()).toEqual(['aboveTenths', 'closeFixed', 'date', 'deferrable', 'flip', 'reverseDay', 't'])
    expect(await s.check(base())).toMatchObject({ flip: null, reverseDay: 0 })
  })

  test('a fee flip through stay-condition 2 is not deferrable', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-01'), costPpm: 10_000, reverseAboveTenths: 199, reverseOnPrice: true })
    await ibFill(f, runId, 'buy', 199, 100_000n, '2026-12-03')
    await seedCloses(f, 'TQQQ', [['2026-12-03', 84_000n], ['2026-12-04', 100_000n], ['2026-12-07', 100_000n]])
    const check = async (costPpm: number) => checkIbSettings((await f.repos.ibRunRepo.get(runId))!, base(), costPpm, { repos: f.repos, now: AM })
    expect(await check(0)).toMatchObject({ flip: 'leaves', deferrable: false })
  })

  test('with today\'s close orders fixed the flip is judged on the next trading day, against that day without the save', async () => {
    const s = await setup()
    await insertSentDay(s.f.repos, { runId: s.runId, tradeDate: '2026-12-08', orders: [] })
    expect(await s.check(base({ reverseAboveTenths: 174 }))).toEqual({ flip: 'enters', deferrable: false, date: '2026-12-09', closeFixed: true, t: '17.500', reverseDay: 1, aboveTenths: 174 })
    expect(await s.check(base({ reverseAboveTenths: 175 }))).toMatchObject({ flip: null, date: '2026-12-09' })
    // A change already dated that day is that day's plan: saving it again flips nothing, though today's plan is not reverse.
    await patchIbSettings(s.runId, { reverseAboveTenths: 174 }, { repos: s.f.repos, now: AM })
    expect(await s.check(base({ reverseAboveTenths: 174 }))).toMatchObject({ flip: null, date: '2026-12-09', reverseDay: 1 })
  })

  test('nothing is written: change rows, the run row, the cycles and the log as before', async () => {
    const s = await setup()
    const before = await s.snapshot()
    await s.check(base({ reverseAboveTenths: 174, volatilityPpm: 120_000 }), 500)
    expect(await s.snapshot()).toBe(before)
    expect(s.f.ib.reverseChanges).toEqual([])
  })
})
