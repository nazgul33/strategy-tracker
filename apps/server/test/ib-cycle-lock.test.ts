import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import { addIbFill, deleteIbFill } from '../src/domain/ib/booking'
import { ensureCycle } from '../src/domain/ib/cycles'
import { confirmIbPending } from '../src/domain/ib/pending'
import { listIbPendingDays } from '../src/domain/ib/pending-list'
import { loadIbDetail, updateIbSettings } from '../src/domain/ib/runs'
import { makeFakes } from './http-fakes'
import { acceptEnd } from './ib-accept-end'
import { ibRunInput } from './ib-day-fixture'
import { detail, post as postCorrection } from './ib-corrections-fixture'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { L, pressTools } from './ib-confirm-checked-fixture'
import { codeOf, confirmSetup, seenOf } from './ib-pending-confirm-fixture'
import { A_START } from './ib-assumed-fixture'
import { nyNow } from './ny-now-fixture'

const MON_AM = '2026-12-07T15:00:00Z'
const TUE_AM = '2026-12-08T15:00:00Z'
const WED_AM = '2026-12-09T15:00:00Z'
const closed = { status: 422, body: { error: 'ib-cycle-closed' } }

const fill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0', filledOn })
const snapshot = (s: IbSetup) => structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles, corrections: s.f.ib.corrections, reverseChanges: s.f.ib.reverseChanges })

// Cycle 1 opens on 2026-12-07 with 9 shares bought, the sell-out on 12-08 ends it; on Wednesday cycle 2 is open and empty.
async function endedRun() {
  const s = await ibSetup(MON_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  const buy = (await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 9, '110', '2026-12-07'))).body.id
  s.setNow(TUE_AM)
  const sell = (await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...fill('sell', 9, '120', '2026-12-08'), ...a }))).body.id
  s.setNow(WED_AM)
  await s.req('GET', `/api/ib/runs/${id}`)
  expect(s.f.ib.cycles).toHaveLength(2)
  return { s, id, buy, sell }
}

describe('a later cycle exists', () => {
  test('a typed fill, an edit, a delete and a move into cycle 1 answer ib-cycle-closed and write nothing', async () => {
    const { s, id, buy, sell } = await endedRun()
    const before = snapshot(s)
    expect(await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-08'))).toEqual(closed)
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 8, '120', '2026-12-08'))).toEqual(closed)
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${buy}`, fill('buy', 8, '110', '2026-12-07'))).toEqual(closed)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${sell}`)).toEqual(closed)
    expect(snapshot(s)).toEqual(before)
    expect(s.f.ib.cycles).toHaveLength(2)

    const buy2 = (await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-09'))).body.id
    const withBuy = snapshot(s)
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${buy2}`, fill('buy', 1, '100', '2026-12-08'))).toEqual(closed)
    expect(snapshot(s)).toEqual(withBuy)
    expect((await s.req('PUT', `/api/ib/runs/${id}/fills/${buy2}`, fill('buy', 2, '100', '2026-12-09'))).status).toBe(204)
  })

  test('a correction dated in an ended cycle answers ib-cycle-closed before any split code (ib-no-recorded-split, ib-split-answered)', async () => {
    const { s, id } = await endedRun()
    const before = snapshot(s)
    expect(await postCorrection(s, id, { kind: 'split', effectiveOn: '2026-12-08' })).toEqual(closed)
    expect(await postCorrection(s, id, { kind: 'manual', effectiveOn: '2026-12-08', shares: 4, avgPrice: '55' })).toEqual(closed)

    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }, [])
    await s.f.repos.ibCorrectionRepo.insert({ runId: id, kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null })
    const answered = snapshot(s)
    expect(await postCorrection(s, id, { kind: 'split', effectiveOn: '2026-12-08' })).toEqual(closed)
    expect(await postCorrection(s, id, { kind: 'manual', effectiveOn: '2026-12-08', shares: 4, avgPrice: '55' })).toEqual(closed)
    expect(snapshot(s)).toEqual(answered)
    expect(before.corrections).toEqual([])
  })

  test('an owner\'s split dated in an ended cycle answers ib-cycle-closed and records no split', async () => {
    const { s, id } = await endedRun()
    const before = snapshot(s)
    expect(await s.req('POST', `/api/ib/runs/${id}/splits`, { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 })).toEqual(closed)
    expect(await s.f.repos.priceSplitRepo.listForTicker('TQQQ')).toEqual([])
    expect(snapshot(s)).toEqual(before)
  })

  test('a "no split" marker that answers no recorded split is not locked', async () => {
    const { s, id } = await endedRun()
    expect(await postCorrection(s, id, { kind: 'none', effectiveOn: '2026-12-08' })).toEqual({ status: 422, body: { error: 'ib-no-split-hold' } })
    await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
    expect((await postCorrection(s, id, { kind: 'none', effectiveOn: '2026-12-08' })).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'none', effectiveOn: '2026-12-08' }])
  })

})

describe('the latest cycle ended', () => {
  test('with no funds for the next: a typed fill dated in it answers ib-cycle-closed; a cash correction still answers ib-cash-after-buy', async () => {
    const s = await ibSetup(MON_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 200, 100_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 200, 5n, '2026-12-08')
    await seedClose(s, 'TQQQ', '2026-12-11', 100_000n)
    s.setNow('2026-12-14T15:00:00Z')
    expect((await detail(s, id)).plan.blocked).toBe('no-funds')
    const before = snapshot(s)
    expect(await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-08'))).toEqual(closed)
    expect(await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-14'))).toEqual(closed)
    expect(await postCorrection(s, id, { kind: 'cash', amountCents: 200_000 })).toEqual({ status: 422, body: { error: 'ib-cash-after-buy' } })
    expect(snapshot(s)).toEqual(before)
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('a record with endedCycle locks the latest cycle: a fill dated in it answers ib-cycle-closed', async () => {
    const s = await ibSetup(MON_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    const buy = (await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 9, '110', '2026-12-07'))).body.id
    s.setNow(TUE_AM)
    expect((await s.req('PUT', `/api/ib/runs/${id}/fills/${buy}`, fill('buy', 9, '110', '2026-12-07'))).status).toBe(204)
    const cycleId = s.f.ib.cycles[0]!.id
    await s.f.repos.ibSettledDayRepo.settle(id, { cycleId, how: 'close', endedCycle: true }, [{ tradeDate: '2026-12-07', how: 'assumed' }], [])
    const before = snapshot(s)
    expect(await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-08'))).toEqual(closed)
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${buy}`, fill('buy', 8, '110', '2026-12-07'))).toEqual(closed)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${buy}`)).toEqual(closed)
    expect(snapshot(s)).toEqual(before)
  })
})

describe('taking back the answer an ended cycle stands on', () => {
  // 20 shares bought on 12-02, 10 sold on 12-03, and a 1-for-20 reverse split recorded for 12-04 takes what is left: the answer ends cycle 1.
  async function endedByAnswer() {
    const s = await ibSetup(MON_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 20, 500_000n, '2026-12-02')
    await seedIbFill(s, id, 'sell', 10, 600_000n, '2026-12-03')
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 1, denominator: 20 }, [])
    expect((await detail(s, id)).plan.blocked).toBe('unsettled')
    const answer: number = (await acceptEnd((a) => postCorrection(s, id, { kind: 'split', effectiveOn: '2026-12-04', ...a }))).body.id
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: '2026-12-04' }])
    return { s, id, answer }
  }

  test('answers ib-cycle-closed, with cycle 2 empty or not', async () => {
    const { s, id, answer } = await endedByAnswer()
    const before = snapshot(s)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/corrections/${answer}`)).toEqual(closed)
    expect(snapshot(s)).toEqual(before)
    expect((await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-04'))).status).toBe(201)
    const withFill = snapshot(s)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/corrections/${answer}`)).toEqual(closed)
    expect(snapshot(s)).toEqual(withFill)
  })

  test('an answer dated in cycle 1 once cycle 2 exists answers ib-cycle-closed, not ib-correction-not-removable, and writes nothing', async () => {
    const { s, id } = await endedRun()
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }, [])
    const answer = await s.f.repos.ibCorrectionRepo.insert({ runId: id, kind: 'split', effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null })
    const before = snapshot(s)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/corrections/${answer}`)).toEqual(closed)
    expect(snapshot(s)).toEqual(before)
  })

  test('an answer dated inside the latest cycle once a record ended it answers ib-cycle-closed', async () => {
    const s = await ibSetup(MON_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 9, '110', '2026-12-07'))
    s.setNow(TUE_AM)
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }, [])
    const answer: number = (await postCorrection(s, id, { kind: 'split', effectiveOn: '2026-12-08' })).body.id
    await s.f.repos.ibSettledDayRepo.settle(id, { cycleId: s.f.ib.cycles[0]!.id, how: 'close', endedCycle: true }, [{ tradeDate: '2026-12-07', how: 'assumed' }], [])
    const before = snapshot(s)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/corrections/${answer}`)).toEqual(closed)
    expect(snapshot(s)).toEqual(before)
  })
})

const base = (over: Partial<IbSettings> = {}): IbSettings => ({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ...over })

describe('the sale that ended cycle 1', () => {
  test('deleting it answers ib-cycle-closed; the change rows of both cycles are as they were', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    const run = async () => (await f.repos.ibRunRepo.get(runId))!
    const one = (side: 'buy' | 'sell', filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 175, price: 100_000n, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await one('buy', '2026-12-07')
    const sellId = await one('sell', '2026-12-08')
    for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
    const deps = { repos: f.repos, now: nyNow('2026-12-09', '05:00') }
    await ensureCycle(await run(), f.repos, '2026-12-09')
    const [c1, c2] = f.ib.cycles.map((c) => c.id) as [number, number]
    f.ib.reverseChanges.push({ id: 90, runId, cycleId: c1, effectiveOn: '2026-12-08', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })
    await updateIbSettings(runId, base({ reverseAboveTenths: 180 }), 0, deps, 'next-day')
    expect(f.ib.reverseChanges.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths])).toEqual([[c1, '2026-12-08', 150], [c2, '2026-12-10', 180]])
    const view = async () => (await loadIbDetail(await run(), deps)).reverse
    const reverse = await view()
    expect(reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: '2026-12-10', aboveTenths: 180, isDefault: false, onPrice: false } })
    const before = structuredClone({ cycles: f.ib.cycles, fills: f.ib.fills, changes: f.ib.reverseChanges })

    await expect(deleteIbFill(await run(), sellId, deps)).rejects.toMatchObject({ kind: 'ib-cycle-closed' })

    expect(structuredClone({ cycles: f.ib.cycles, fills: f.ib.fills, changes: f.ib.reverseChanges })).toEqual(before)
    expect(await view()).toEqual(reverse)
  })
})

describe('a waiting row dated in an ended cycle', () => {
  test('is listed cycleClosed: true, and a tick on it makes the press day stale', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.fill('sell', 10, 320_000n, '2026-12-02')
    await addIbFill(t.run, { side: 'buy', shares: 5, price: '31', fee: '0', filledOn: '2026-12-04' }, t.deps)
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    const old = await t.pending({ filledOn: '2026-12-02', shares: 1, price: 310_000n })
    const fresh = await t.pending({ filledOn: '2026-12-04', shares: 1, price: 310_000n })
    const listed = await listIbPendingDays(t.run, t.deps)
    expect(listed.map((r) => [r.id, r.cycleClosed])).toEqual([[old, true], [fresh, false]])

    const p = pressTools(t)
    const [g] = (await p.groups()).filter((x) => x.day === '2026-12-02')
    expect(g!.lines.find((l) => l.left?.key === L(old))!.left!.disabled).toBe('cycle-closed')
    const res = await p.press({ '2026-12-02': { take: [L(old)] } })
    expect(res.days.find((d) => d.day === '2026-12-02')).toMatchObject({ status: 'stale', refused: [{ key: L(old), error: 'pending-view-changed' }] })
    expect(await p.status(old)).toBe('pending')
  })

  test('a latest cycle that has ended, with the next one not opened yet, lists a row dated in it cycleClosed', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.fill('sell', 10, 320_000n, '2026-12-02')
    expect(t.f.ib.cycles).toHaveLength(1)
    const id = await t.pending({ filledOn: '2026-12-02', shares: 1, price: 310_000n })
    expect((await listIbPendingDays(t.run, t.deps)).map((r) => [r.id, r.cycleClosed])).toEqual([[id, true]])
    expect(t.f.ib.cycles).toHaveLength(1)
  })

  test('a row of a cycle that is still running is not cycleClosed', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    const id = await t.pending({ filledOn: '2026-12-02', shares: 1, price: 310_000n })
    expect((await listIbPendingDays(t.run, t.deps)).map((r) => [r.id, r.cycleClosed])).toEqual([[id, false]])
  })

  test('a row dated before the run began is in no cycle: not cycleClosed, and its confirm answers ib-before-start', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.fill('sell', 10, 320_000n, '2026-12-02')
    await addIbFill(t.run, { side: 'buy', shares: 5, price: '31', fee: '0', filledOn: '2026-12-04' }, t.deps)
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    const early = await t.pending({ filledOn: '2026-11-30', shares: 1, price: 310_000n })
    expect((await listIbPendingDays(t.run, t.deps)).map((r) => [r.id, r.cycleClosed])).toEqual([[early, false]])

    expect(await codeOf(confirmIbPending(t.run, early, t.deps, await seenOf(t, early)))).toBe('ib-before-start')
    expect((await t.f.repos.ibPendingRepo.get(t.runId, early))!.status).toBe('pending')
  })
})
