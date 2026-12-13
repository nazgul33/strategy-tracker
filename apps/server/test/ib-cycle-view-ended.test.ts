import { describe, expect, test } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { cycleViews } from '../src/domain/ib/view'
import { acceptEnd } from './ib-accept-end'
import { post } from './ib-corrections-fixture'
import { ibRunInput } from './ib-day-fixture'
import { M, nineShares } from './ib-end-morning-fixture'
import { TUE_AM, ibSetup, newIbRun, seedIbFill, startCycleOn } from './ib-http-fixture'
import { makeFakes } from './http-fakes'

// Cycle 1 buys 9 on 12-07 and sells them on 12-08, so it ends on the morning of 12-09.
async function soldOutRun(opts: { noFunds?: boolean; closedOn?: string; sell?: boolean } = {}) {
  const f = makeFakes()
  const id = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'ib', '2026-12-07'))
  const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
    f.repos.ibFillRepo.insert({ runId: id, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
  await fill('buy', 110_000n, '2026-12-07')
  if (opts.sell !== false) await fill('sell', 120_000n, '2026-12-08')
  if (opts.noFunds) {
    f.ib.fills[1]!.price = 1n
    f.ib.fills[0]!.price = 2_000_000_000n
  }
  if (opts.closedOn !== undefined) await f.repos.ibRunRepo.updateStatus(id, 'closed', null, opts.closedOn)
  const views = async () => cycleViews((await ensureCycle((await f.repos.ibRunRepo.get(id))!, f.repos, '2026-12-10')).parts)
  return { f, id, views }
}

describe('the cycle view reads ended from the replay', () => {
  test('a cycle that ended with no funds for the next is ended, with its end date', async () => {
    const { f, views } = await soldOutRun({ noFunds: true })
    const v = await views()
    expect(f.ib.cycles).toHaveLength(1)
    expect(v).toHaveLength(1)
    expect(v[0]).toMatchObject({ seq: 1, ended: true, endDate: '2026-12-08' })
  })

  test('a closed run whose last cycle sold out shows it ended', async () => {
    const { f, views } = await soldOutRun({ closedOn: '2026-12-08' })
    const v = await views()
    expect(f.ib.cycles).toHaveLength(1)
    expect(v[0]).toMatchObject({ seq: 1, ended: true, endDate: '2026-12-08', realizedCents: 900 })
  })

  test('a closed run that still holds its shares is not ended', async () => {
    const { views } = await soldOutRun({ closedOn: '2026-12-08', sell: false })
    expect((await views())[0]).toMatchObject({ seq: 1, ended: false, endDate: null })
  })

  test('an ended cycle the next one followed keeps the date of its last fill', async () => {
    const { views } = await soldOutRun()
    const v = await views()
    expect(v.map((c) => [c.seq, c.ended, c.endDate])).toEqual([[1, true, '2026-12-08'], [2, false, null]])
  })
})

describe('a split that takes the last shares (no sale)', () => {
  const cycles = async (s: Awaited<ReturnType<typeof nineShares>>['s'], id: number) => (await s.req('GET', `/api/ib/runs/${id}/cycles`)).body

  test('while the split is unanswered the cycle is not shown as ended', async () => {
    const { s, id } = await nineShares()
    expect(await cycles(s, id)).toMatchObject([{ seq: 1, ended: false, endDate: null }])
  })

  test('once answered the cycle is ended on the split morning, with the write-off in its result', async () => {
    const { s, id } = await nineShares()
    expect((await acceptEnd((a) => post(s, id, { kind: 'split', effectiveOn: M, ...a }))).status).toBe(201)
    expect(await cycles(s, id)).toMatchObject([
      { seq: 2, ended: false, endDate: null },
      { seq: 1, ended: true, endDate: M, realizedCents: -90_000, laterSplits: [] },
    ])
  })
})

describe('a cycle ended by an accepted write before its end morning', () => {
  test('the Cycles tab reads it as ended, dated the sale, while the next cycle is not opened yet', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
    const sell = { side: 'sell', shares: 9, price: '110', fee: '0', filledOn: '2026-12-08' }
    expect((await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...sell, ...a }))).status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.req('GET', `/api/ib/runs/${id}/cycles`)).body).toMatchObject([{ seq: 1, ended: true, endDate: '2026-12-08' }])
  })
})
