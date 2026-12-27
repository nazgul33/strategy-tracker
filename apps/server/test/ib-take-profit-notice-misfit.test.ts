import { describe, expect, test } from 'bun:test'
import { renderIbTakeProfit } from '@st/telegram/ib'
import { REACHED, WED, setup } from './ib-take-profit-fixture'

const MISFIT_LINE = (time: string, session: string) =>
  `Tq (TQQQ): the take-profit price $52.10 was reached in the half hour from ${time} New York (${session}), but the run's fills do not hold with that sale, so nothing is assumed sold. If the order filled, book it on the run's page.`

describe('a misfit early day of today is told once, with the misfit line', () => {
  test('a pre-market candle names its session', async () => {
    const t = await setup()
    await t.withOrders()
    await t.fill('sell', 95, 330_000n, '2026-12-08')
    t.candle(WED, '09:00', 'pre', REACHED)
    expect(await t.step()).toBe(1)
    expect(t.sent).toEqual([MISFIT_LINE('09:00', 'pre-market')])
  })

  test('the Korean line has no placeholder left and names the figures', () => {
    const ko = renderIbTakeProfit(
      { name: 'Tq', ticker: 'TQQQ', price: 521_000n, shares: 10, date: WED, kind: 'misfit', seen: { by: 'candle', at: '2026-12-09T15:00:00.000Z', session: 'regular' } },
      'ko',
    )
    expect(ko).not.toContain('{')
    expect(ko).toContain('Tq (TQQQ)')
    expect(ko).toContain('$52.10')
    expect(ko).toContain('10:00(뉴욕 시간)')
    expect(ko).toContain('정규장')
  })
})
