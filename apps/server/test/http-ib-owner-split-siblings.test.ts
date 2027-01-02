import { describe, it, expect } from 'bun:test'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { openHeld } from './ib-held-fixture'
import { newIbRun, seedClose, seedIbCorrection, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { addRun, DAY, enter, position, remove, sell, THREE_FOR_TWO, THU_AM } from './ib-owner-split-fixture'

const split = (effectiveOn: string, ratioNum = 3, ratioDen = 2) => ({ effectiveOn, ratioNum, ratioDen })
const HALVE = split(DAY, 1, 2)

describe('IB split entered by hand: the other runs on the ticker', () => {
  it('resumes no sibling: a held one stays paused with the split he entered, and a running one is stopped for it', async () => {
    const { s, id } = await position()
    s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    const held = await addRun(s, 10, 'held')
    const running = await addRun(s, 10, 'running')
    // the held run's event is a jump of 2026-12-07
    await openHeld(s.f.repos, held, DAY)

    expect((await enter(s, id, split('2026-12-07'))).status).toBe(201)
    for (const runId of [held, running]) {
      expect(s.f.ib.runs.find((r) => r.id === runId)).toMatchObject({ status: 'paused', pauseCause: 'split' })
      const open = (await s.f.repos.splitEventRepo.listForRun(runId)).filter((e) => e.closedAt === null)
      expect(open.map((e) => [e.effectiveOn, e.found])).toEqual([['2026-12-07', 'recorded']])
    }
    expect(s.f.ib.holds.filter((h) => h.runId === held).map((h) => h.toDate)).toEqual([null])
    expect(s.f.ib.runs.find((r) => r.id === id)!.status).toBe('active')
  })

  it('the entry\'s refusal lists every run it breaks, ascending', async () => {
    const { s, id } = await position()
    const first = await addRun(s, 10, 'first')
    const second = await addRun(s, 10, 'second')
    const third = await addRun(s, 10, 'third')
    s.setNow(THU_AM)
    for (const run of [third, first, second]) expect((await sell(s, run, 8)).status).toBe(201)
    const res = await enter(s, id, HALVE)
    expect(res).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [first, second, third] } })
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])
  })

  it('a run whose own write would be ib-split-answer-first: the sibling that breaks is named', async () => {
    const s = (await position()).s
    const id = await newIbRun(s, { name: 'own', splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
    await seedIbFill(s, id, 'sell', 8, 1_000_000n, '2026-12-04')
    await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
    // a provider's 1-for-10 split of 12-03 is assumed: the booked sell of 8 is more than the 1 share left, and a new split cannot mend that
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 1, denominator: 10 }, [])
    const other = await addRun(s, 10, 'other')
    await seedIbCorrection(s, other, { kind: 'none', effectiveOn: '2026-12-03' })
    await seedIbFill(s, other, 'sell', 8, 900_000n, '2026-12-07')
    const body = { effectiveOn: '2026-12-04', ratioNum: 1, ratioDen: 2 }
    expect(await enter(s, id, body)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    // with the sibling out of the way the entering run's own refusal shows
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null)
    expect(await enter(s, id, body)).toEqual({ status: 422, body: { error: 'ib-split-answer-first' } })
  })
})

const lowerCase = (s: IbSetup, id: number) => { s.f.ib.runs.find((r) => r.id === id)!.ticker = 'tqqq' }

describe('IB split entered by hand: a run whose ticker is stored in lower case', () => {
  async function pair() {
    const { s, id } = await position()
    s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    return { s, id, sibling: await addRun(s, 10, 'sibling') }
  }
  const stopped = { status: 'paused', pauseCause: 'split' }

  it('a run on "tqqq" enters the split under TQQQ, the sibling on "TQQQ" is stopped for it, and the run removes the split', async () => {
    const { s, id, sibling } = await pair()
    lowerCase(s, id)

    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 3, denominator: 2, source: 'owner' }])
    expect(s.f.ib.runs.find((r) => r.id === sibling)).toMatchObject(stopped)

    const corrId = s.f.ib.corrections[0]!.id
    expect((await s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)).status).toBe(204)
    expect((await remove(s, id, DAY)).status).toBe(204)
    expect(s.f.priceSplits).toEqual([])
  })

  it('a sibling stored on "tqqq" is stopped by the split of the run on "TQQQ"', async () => {
    const { s, id, sibling } = await pair()
    lowerCase(s, sibling)

    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    expect(s.f.ib.runs.find((r) => r.id === sibling)).toMatchObject(stopped)
  })
})
