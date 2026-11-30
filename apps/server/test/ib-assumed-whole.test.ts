import { describe, expect, it } from 'bun:test'
import { ibBookIssue, ibBooks } from '@st/strategies/infinite-buying'
import { ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import { bookedSliceOf, type IbParts } from '../src/domain/ib/load'
import { loadIbDetail } from '../src/domain/ib/runs'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_NEXT, assumedOf, assumedSetup, latestCycle, order } from './ib-assumed-fixture'

const READ_ON = '2026-12-09'
const BUY = order('buy', 'loc', 'main', 314_000n, 12)
const buy = (shares: number) => [order('buy', 'loc', 'main', 314_000n, shares)]
const sell = (shares: number) => [order('sell', 'moc', 'quarter', null, shares)]

const flagsOf = (p: IbParts) => assumedOf(p).days.map((d) => [d.date, d.flag])
/** The books every reader gets, and whether they and the booked entries alone pass the books check. */
function shown(p: IbParts) {
  const slice = sliceOf(p, latestCycle(p))
  const booked = bookedSliceOf(p, latestCycle(p))
  return {
    books: ibBooks(slice.cycle, slice.fills, slice.corrections),
    issue: ibBookIssue(slice.cycle, slice.fills, slice.corrections),
    bookedIssue: ibBookIssue(booked.cycle, booked.fills, booked.corrections),
  }
}

/** A run that holds `shares` bought at $31.50 on 12-01; with 100 of them $6,850 of cash is left. */
async function holding(shares = 100) {
  const s = await assumedSetup()
  if (shares > 0) await s.fill('buy', shares, 315_000n, '2026-12-01')
  return s
}

describe('assumed days are judged on the whole books', () => {
  it('an assumed buy that carries a later booked sell is not dropped, and neither is the assumed sell before it', async () => {
    const s = await holding()
    // 12-04: the high reaches the take-profit of 75 shares. 12-07: the close fills a buy of 12.
    await s.sent('2026-12-04', [order('sell', 'limit', 'take-profit', 362_000n, 75)])
    await s.close('2026-12-04', 312_000n, 365_000n)
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    const before = await s.partsAt(A_NEXT)
    expect(flagsOf(before)).toEqual([['2026-12-04', null], [A_DAY, null]])
    expect(shown(before).books.shares).toBe(37)
    // A sell of 28 of those 37 is booked for 12-08. Without the assumed buy only 25 would be left to sell.
    await s.fill('sell', 28, 311_000n, A_NEXT)
    const p = await s.partsAt(READ_ON)
    expect(flagsOf(p)).toEqual([['2026-12-04', null], [A_DAY, null]])
    expect(shown(p)).toMatchObject({ books: { shares: 9 }, issue: null, bookedIssue: null })
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const detail = await loadIbDetail(run, { repos: s.f.repos, now: { today: READ_ON, time: '05:00' } })
    expect([detail.books.shares, detail.plan.shares]).toEqual([9, 9])
  })

  it('an assumed sell whose cash pays a later booked buy is not dropped, and neither is the assumed buy before it', async () => {
    const s = await holding(10)
    // $9,685 of cash. 12-04 buys 300 at $31.20; 12-07 sells them at $33.00, which leaves $10,211.52.
    await s.sent('2026-12-04', buy(300))
    await s.close('2026-12-04', 312_000n)
    await s.sent(A_DAY, sell(300))
    await s.close(A_DAY, 330_000n)
    // Booked for 12-08: a buy for $9,952, more than the booked entries alone can pay.
    await s.fill('buy', 320, 311_000n, A_NEXT)
    const p = await s.partsAt(READ_ON)
    expect(flagsOf(p)).toEqual([['2026-12-04', null], [A_DAY, null]])
    expect(assumedOf(p).days.map((d) => d.fills.map((f) => [f.id, f.side, f.shares]))).toEqual([
      [[ASSUMED_FILL_ID_BASE, 'buy', 300]], [[ASSUMED_FILL_ID_BASE + 1, 'sell', 300]],
    ])
    expect(shown(p)).toMatchObject({ books: { shares: 330, cashCents: 25_952 }, issue: null, bookedIssue: 'negative-cash' })
  })

  it('nothing more is dropped when the booked entries alone fail before any assumed day', async () => {
    const s = await holding(0)
    // A sell of 5 with nothing held is booked for 12-02: the books fail there whatever is assumed later.
    await s.fill('sell', 5, 312_000n, '2026-12-02')
    await s.sent('2026-12-04', [BUY])
    await s.close('2026-12-04', 312_000n)
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    const p = await s.partsAt(A_NEXT)
    expect(flagsOf(p)).toEqual([['2026-12-04', null], [A_DAY, null]])
    expect(shown(p)).toMatchObject({ books: { shares: -5 + 12 + 12 }, issue: 'negative-shares', bookedIssue: 'negative-shares' })
  })

  it('two days give way in turn when neither can come back', async () => {
    const s = await holding()
    await s.sent('2026-12-03', sell(60))
    await s.close('2026-12-03', 312_000n)
    await s.sent('2026-12-04', sell(50))
    await s.close('2026-12-04', 312_000n)
    await s.fill('sell', 70, 311_000n, A_DAY)
    // Round 1: 40 left on 12-03, -10 on 12-04: the first failing day is 12-04, and 12-04 gives way.
    // Round 2: 40 on 12-03, -30 on 12-07: the first failing day is 12-07, and 12-03 gives way. 30 are left and the books fit.
    // Neither comes back: 100 - 60 - 70 and 100 - 50 - 70 are both below zero.
    const p = await s.partsAt(A_NEXT)
    expect(flagsOf(p)).toEqual([['2026-12-03', 'misfit'], ['2026-12-04', 'misfit']])
    expect(assumedOf(p).days.map((d) => [d.fills.length, d.rows.length, d.open])).toEqual([[0, 1, true], [0, 1, true]])
    expect(shown(p)).toMatchObject({ books: { shares: 30 }, issue: null, bookedIssue: null })
  })

  it('a day dropped on the way to the cause comes back', async () => {
    const s = await holding()
    await s.sent('2026-12-03', sell(40))
    await s.close('2026-12-03', 312_000n)
    await s.sent('2026-12-04', sell(40))
    await s.close('2026-12-04', 312_000n)
    await s.sent(A_DAY, buy(5))
    await s.close(A_DAY, 310_200n)
    await s.fill('sell', 60, 311_000n, A_NEXT)
    // Round 1: 60, 20, 25, then -35 on 12-08: the first failing day is 12-08, and the newest day before it, the buy of 12-07, gives way.
    // Round 2: 60, 20, then -40 on 12-08: 12-04 gives way. 100 - 40 - 60 = 0 fits.
    // Back, oldest first: 12-04 does not fit (-40 again); the buy of 12-07 does (100 - 40 + 5 - 60 = 5) and counts again.
    const p = await s.partsAt(READ_ON)
    expect(flagsOf(p)).toEqual([['2026-12-03', null], ['2026-12-04', 'misfit'], [A_DAY, null]])
    expect(assumedOf(p).days.map((d) => d.fills.map((f) => [f.id, f.side, f.shares]))).toEqual([
      [[ASSUMED_FILL_ID_BASE, 'sell', 40]], [], [[ASSUMED_FILL_ID_BASE + 1, 'buy', 5]],
    ])
    expect(shown(p)).toMatchObject({ books: { shares: 5 }, issue: null, bookedIssue: null })
  })

  it('a day comes back also when the booked entries alone fail, if the books fit with it', async () => {
    const s = await holding(10)
    await s.sent('2026-12-04', sell(10))
    await s.close('2026-12-04', 312_000n)
    await s.sent(A_DAY, buy(6))
    await s.close(A_DAY, 310_200n)
    // Booked for 12-08: a sell of 12 of the 10 shares booked. Only the assumed buy of 12-07 makes it possible.
    await s.fill('sell', 12, 311_000n, A_NEXT)
    // Round 1: 0, 6, then -6 on 12-08: the buy of 12-07 gives way. Round 2: 0, then -12 on 12-08: 12-04 gives way.
    // The booked entries alone fail on 12-08 (-2) and no counted day is left. Back: 12-04 does not fit; the buy does (10 + 6 - 12 = 4).
    const p = await s.partsAt(READ_ON)
    expect(flagsOf(p)).toEqual([['2026-12-04', 'misfit'], [A_DAY, null]])
    expect(shown(p)).toMatchObject({ books: { shares: 4 }, issue: null, bookedIssue: 'negative-shares' })
  })

  it('when the booked entries alone fail after an assumed day, the days before the failure are dropped and stay dropped', async () => {
    const s = await holding(0)
    await s.sent(A_DAY, buy(3))
    await s.close(A_DAY, 310_200n)
    // Booked for 12-08: a sell of 5 with nothing booked to sell. The assumed buy of 3 is not enough for it.
    await s.fill('sell', 5, 311_000n, A_NEXT)
    // 3 on 12-07, -2 on 12-08: 12-07 gives way. Then the booked entries alone fail on 12-08, and with the buy back they still do.
    const p = await s.partsAt(READ_ON)
    expect(flagsOf(p)).toEqual([[A_DAY, 'misfit']])
    expect(assumedOf(p).days[0]).toMatchObject({ fills: [], open: true, rows: [{ outcome: 'filled' }] })
    expect(shown(p)).toMatchObject({ books: { shares: -5 }, issue: 'negative-shares', bookedIssue: 'negative-shares' })
  })
})
