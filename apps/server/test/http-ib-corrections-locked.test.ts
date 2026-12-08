import { describe, test, expect } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { withRunLock } from '../src/domain/run-lock'
import { ibSetup, newIbRun, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const MON_AM = '2026-12-07T15:00:00Z'
const SPLIT_DAY = '2026-12-04'

const list = (s: IbSetup, id: number) => s.req('GET', `/api/ib/runs/${id}/corrections`)

/** 20 shares bought on 12-02, `sold` of them sold on 12-03, and a 1-for-20 reverse split recorded for 12-04. Nothing has read the run yet. */
async function reverseSplit(sold: number) {
  const s = await ibSetup(MON_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 20, 500_000n, '2026-12-02')
  await seedIbFill(s, id, 'sell', sold, 600_000n, '2026-12-03')
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 20 }, [])
  return { s, id }
}

describe('GET /api/ib/runs/:id/corrections', () => {
  test('the list reads the run under its lock and freezes the next cycle as every read does', async () => {
    const { s, id } = await reverseSplit(20)
    const answer = (await s.f.repos.ibCorrectionRepo.insert({ runId: id, kind: 'split', effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 20, shares: null, avgPrice: null, amountCents: null, note: null }))!
    expect(s.f.ib.cycles).toHaveLength(1)

    let release!: () => void
    let acquired!: () => void
    const got = new Promise<void>((r) => { acquired = r })
    const held = withRunLock(id, () => new Promise<void>((r) => { release = r; acquired() }))
    await got
    let done = false
    const req = list(s, id).then((r) => { done = true; return r })
    await new Promise((r) => setTimeout(r, 30))
    const waited = !done
    release()
    await held
    const res = await req
    expect(waited).toBe(true)

    expect(res.status).toBe(200)
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: SPLIT_DAY }])
    expect(res.body).toMatchObject([{ id: answer, kind: 'split', effectiveOn: SPLIT_DAY, cycleSeq: 2, answersSplit: true, ratioMismatch: false, recordedRatio: { ratioNum: 1, ratioDen: 20 } }])
  })

  test('an answer the previous cycle ended on reads answersSplit false, and keeps its recorded ratio', async () => {
    const { s, id } = await reverseSplit(10)
    const res = await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'split', effectiveOn: SPLIT_DAY, ...a }))
    expect(res.status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(2)
    const body = (await list(s, id)).body
    expect(body).toMatchObject([{ id: res.body.id, kind: 'split', answersSplit: false, ratioMismatch: false, recordedRatio: { ratioNum: 1, ratioDen: 20 } }])
  })

  test('an answer no cycle end rests on still reads answersSplit true', async () => {
    const { s, id } = await reverseSplit(20)
    const res = await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'split', effectiveOn: SPLIT_DAY })
    expect(res.status).toBe(201)
    expect((await list(s, id)).body).toMatchObject([{ id: res.body.id, answersSplit: true }])
  })

  test('a mismatching answer carries both ratios; an answer to a split of another ratio keeps ratioMismatch', async () => {
    const { s, id } = await reverseSplit(20)
    await s.f.repos.ibCorrectionRepo.insert({ runId: id, kind: 'split', effectiveOn: SPLIT_DAY, ratioNum: 1, ratioDen: 10, shares: null, avgPrice: null, amountCents: null, note: null })
    expect((await list(s, id)).body).toMatchObject([{ ratioNum: 1, ratioDen: 10, ratioMismatch: true, recordedRatio: { ratioNum: 1, ratioDen: 20 } }])
  })
})
