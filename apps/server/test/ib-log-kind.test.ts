import { describe, expect, test } from 'bun:test'
import type { NyNow } from '../src/domain/ib/order-day'
import { logIbPlan } from '../src/domain/ib/resend'
import { IB_PREV, IB_TODAY, ibDaySetup, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const at = (time: string, today = IB_TODAY): NyNow => nyNow(today, time)

/** A run on TQQQ since Monday with Monday's close stored and no price of today. */
async function setup() {
  const s = await ibDaySetup({}, { premarket: null })
  await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
  return s
}

/** The owner's Resend (the route's `logIbPlan`) at `now`. */
async function resend(s: Setup, now: NyNow): Promise<'blocked' | 'logged'> {
  const logged = await logIbPlan((await s.f.repos.ibRunRepo.get(s.runId))!, 'en', { repos: s.f.repos, now })
  if (logged === 'blocked') return 'blocked'
  logged.turn.done()
  return 'logged'
}

describe('the kind of a Resend row', () => {
  test.each([
    ['at 04:29 of the order day', at('04:29')], ['at 04:30 of the order day', at('04:30')], ['at 20:00 the evening before', at('20:00', IB_PREV)],
  ])('a Resend with no price of the day %s is blocked and writes nothing', async (_name, now) => {
    const s = await setup()
    expect(await resend(s, now)).toBe('blocked')
    expect(s.f.ib.logs).toEqual([])
    expect(s.sent).toEqual([])
  })

  test('a Resend with a stored price is a resend row at any hour', async () => {
    const s = await setup()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    expect(await resend(s, at('04:00'))).toBe('logged')
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['resend', IB_TODAY]])
  })
})
