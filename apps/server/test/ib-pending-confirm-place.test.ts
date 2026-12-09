import { describe, test, expect, spyOn } from 'bun:test'
import { confirmIbPending } from '../src/domain/ib/pending'
import { listIbPendingPlaced } from '../src/domain/ib/pending-list'
import { A_START, DAY_ORDERS, order } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { WED, confirmSetup, seenOf } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const TP = 362_000n
const SECOND_TP = 350_000n
const AT_16_30 = nyNow(WED, '16:30')

/** 100 shares booked; WED's DAY_ORDERS sent at 04:30; no close for WED; the clock at 16:30 on WED, so WED is not counted yet. */
async function setup(ticker?: string) {
  const t = await confirmSetup(ticker, AT_16_30)
  const k = candlesKit(t.f, t.runId, t.run.ticker)
  await t.fill('buy', 100, 315_000n, A_START)
  await k.sentAt(WED, '04:30', DAY_ORDERS)
  return { t, k }
}
type Setup = Awaited<ReturnType<typeof setup>>

const takeProfitRow = (s: Setup, over: { orderPrice?: bigint | null; price?: bigint } = {}) =>
  s.t.pending({ side: 'sell', shares: 75, price: over.price ?? TP, orderPrice: 'orderPrice' in over ? over.orderPrice! : TP, filledOn: WED })

const confirm = async (s: Setup, id: number) => {
  await confirmIbPending(s.t.run, id, s.t.deps, await seenOf(s.t, id))
  return (await s.t.f.repos.ibFillRepo.listForRun(s.t.runId)).at(-1)!
}

describe('a take-profit row of a day not counted yet is stored with the place of the candles\' judgement', () => {
  test('a take-profit row confirmed at 16:30 with a post candle reaching the price is stored after-close', async () => {
    const s = await setup()
    s.k.candle(WED, '16:00', 'post', 363_000n)
    const id = await takeProfitRow(s)
    expect(await seenOf(s.t, id)).toEqual({ label: 'not-checked', kind: 'take-profit', marked: false })
    expect(await confirm(s, id)).toMatchObject({ side: 'sell', shares: 75, orderKind: 'take-profit', dayPart: 'after-close' })
  })

  test('with a regular candle reaching it: before-close', async () => {
    const s = await setup()
    s.k.candle(WED, '10:00', 'regular', 363_000n)
    expect(await confirm(s, await takeProfitRow(s))).toMatchObject({ orderKind: 'take-profit', dayPart: 'before-close' })
  })

  test('with no candle reaching it: before-close (the typed rule)', async () => {
    const s = await setup()
    s.k.candle(WED, '10:00', 'regular', 340_000n)
    expect(await confirm(s, await takeProfitRow(s))).toMatchObject({ orderKind: 'take-profit', dayPart: 'before-close' })
  })

  test('with a 10× candle (dropped, previous close 310_000n stored for 2026-12-08): before-close', async () => {
    const s = await setup('IBC2')
    await s.t.close('2026-12-08', 310_000n)
    s.k.candle(WED, '16:00', 'post', 3_620_000n)
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(await confirm(s, await takeProfitRow(s))).toMatchObject({ orderKind: 'take-profit', dayPart: 'before-close' })
      expect(log.mock.calls.filter((c) => String(c[0]).includes('[ib-candles] dropped IBC2 2026-12-09'))).toHaveLength(1)
    } finally { log.mockRestore() }
  })

  test('a buy row of that day is stored at the close as today', async () => {
    const s = await setup()
    s.k.candle(WED, '16:00', 'post', 363_000n)
    const id = await s.t.pending({ side: 'buy', shares: 12, price: 314_000n, orderPrice: 314_000n, filledOn: WED })
    expect(await confirm(s, id)).toMatchObject({ side: 'buy', orderKind: 'main', dayPart: 'close' })
  })

  test('the judged order is an earlier row\'s: a row at the newer row\'s price gets the typed rule, a row at the earlier price the candle\'s', async () => {
    const resend = [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'limit', 'take-profit', SECOND_TP, 75)]
    const twoRows = async () => {
      const s = await setup()
      await s.k.sentAt(WED, '11:10', resend, { kind: 'resend' })
      s.k.candle(WED, '10:00', 'regular', 363_000n)
      return s
    }
    const earlier = await twoRows()
    const idEarlier = await takeProfitRow(earlier)
    const [listed] = await listIbPendingPlaced(earlier.t.run, earlier.t.deps)
    expect(listed).toMatchObject({ view: { id: idEarlier, label: 'not-checked', bookKind: 'take-profit' }, judged: 'before-close' })
    expect(listed!.view.order).toMatchObject({ kind: 'take-profit', price: TP, outcome: null, fillPrice: null })
    expect(await confirm(earlier, idEarlier)).toMatchObject({ orderKind: 'take-profit', orderPrice: TP, dayPart: 'before-close' })

    const newer = await twoRows()
    const idNewer = await takeProfitRow(newer, { orderPrice: SECOND_TP, price: SECOND_TP })
    expect((await listIbPendingPlaced(newer.t.run, newer.t.deps))[0]).toMatchObject({ view: { label: 'not-checked', order: null, bookKind: null }, judged: null })
    expect(await confirm(newer, idNewer)).toMatchObject({ orderKind: null, dayPart: 'close' })
  })
})
