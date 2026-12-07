import { describe, expect, it } from 'bun:test'
import type { IbOrderDto } from '../src/domain/ib/order-wire'
import { A_DAY, A_TICKER, DAY_ORDERS, order } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { candlesKit } from './ib-candles-fixture'

const WED = '2026-12-09'
const CHATS = ['42']
const LINE = "Today's take-profit ("
/** Wednesday 2026-12-09, 11:00 New York. */
const WED_1100 = '2026-12-09T16:00:00Z'

/**
 * 100 shares held; Monday's orders were sent and its close fills the main buy. The morning's orders of Wednesday (04:30) are the plan as it
 * was, the 10:00 candle reached their take-profit, and it is 11:00.
 */
async function wednesday() {
  const s = await assumedHttp('2026-12-09T15:35:00Z', { allowedChatIds: CHATS })
  const k = candlesKit(s.f, s.runId, A_TICKER)
  await s.hold(100)
  await k.sentAt(A_DAY, '04:30', DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  await s.close('2026-12-08', 310_000n, 318_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: WED, price: 320_000n, source: 'premarket' })
  const planned: IbOrderDto[] = (await s.detail()).plan.orders
  await k.sentAt(WED, '04:30', planned.map((o) => order(o.side, o.type as 'loc', o.kind as 'main', o.price === null ? null : BigInt(o.price), o.shares, o.remarks as [])))
  const tp = planned.find((o) => o.kind === 'take-profit')!
  k.candle(WED, '10:00', 'regular', BigInt(tp.price!) + 1_000n)
  s.setNow(WED_1100)
  return { ...s, tp }
}

describe('an orders message sent while the day\'s take-profit is assumed or booked', () => {
  it('a settle at 11:00 sends orders that replace the morning\'s and say the take-profit is already assumed', async () => {
    const s = await wednesday()
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'assumed' }])
    const res = await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])
    expect(res).toMatchObject({ status: 201, body: { resent: true } })
    expect(s.f.sent).toHaveLength(1)
    const lines = s.f.sent[0]!.text.split('\n')
    expect(lines[1]).toBe('These replace the orders sent earlier today.')
    const price = (BigInt(s.tp.price!) / 100n).toString()
    expect(lines[2]).toStartWith(`${LINE}${s.tp.shares} @ $${price.slice(0, -2)}.${price.slice(-2)}) is already assumed filled: the price was reached in the half hour from 10:00 New York (regular session).`)
  })

  it('the resend row is stamped with the HTTP clock', async () => {
    const s = await wednesday()
    expect((await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])).body.resent).toBe(true)
    const rows = await s.f.repos.ibDayLogRepo.listSent(s.runId, WED)
    expect(rows.map((r) => r.sentAt)).toEqual([Date.parse(`${WED}T09:30:00Z`) / 1000, Date.parse(WED_1100) / 1000])
  })

  it('"Resend" says it too; a typed take-profit fill makes it "booked"', async () => {
    const s = await wednesday()
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    expect(s.f.sent[0]!.text).toContain(LINE)
    const typed = await s.addFill({ side: 'sell', shares: s.tp.shares, price: '11.5', fee: '0', filledOn: WED, orderKind: 'take-profit' })
    expect(typed.status).toBe(201)
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    const text = s.f.sent[1]!.text
    expect(text).toContain("Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell.")
    expect(text).not.toContain('already assumed')
  })

  it('without the candle there is no such line', async () => {
    const s = await wednesday()
    s.f.bars.rows.length = 0
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    expect(s.f.sent[0]!.text).not.toContain(LINE)
  })
})
