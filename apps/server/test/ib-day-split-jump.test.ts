import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { renderIbDayCancelled } from '@st/telegram/ib'
import { t } from '@st/telegram/i18n'
import { storedDaysOf } from '../src/domain/ib/day-plan'
import { holdSplitJumps } from '../src/wire/ib-split-jump'
import { storePassPrices } from '../src/wire/ib-price-today'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, ibRunInput } from './ib-day-fixture'
import { premarketSetup, sentOnLastClose } from './ib-premarket-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const JUMP = 50_500n // $5.05 against the last close of $10.00: a 2-for-1 split band

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

/** The run holds 10 shares bought at the last close, so a split on the morning changes its books. */
async function holding() {
  const s = await premarketSetup()
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  return s
}
const envOf = (s: Awaited<ReturnType<typeof premarketSetup>>) => ({
  repos: s.f.repos, today: s.deps.today, now: s.deps.now,
  notify: { allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.deps.repos.notificationRepo }, lang: 'en' as const,
})
const status = async (s: Awaited<ReturnType<typeof premarketSetup>>, id = s.runId) => (await s.f.repos.ibRunRepo.get(id))!

describe('the IB passes hold a run that holds shares when the pre-market price moved like a split', () => {
  test('04:30 with a jump price: the step stores it, holds the run before planning, one hold message with the pre-market line and no cancel line, counts all 0', async () => {
    const s = await holding()
    s.price.value = JUMP
    expect(await s.pass('04:30')).toEqual(NONE)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds).toHaveLength(1)
    expect(s.f.ib.holds[0]).toMatchObject({ runId: s.runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 100_000n, priceAfter: JUMP })
    expect(s.kinds()).toEqual(['paused'])
    expect(s.sent).toHaveLength(1)
    const lines = s.sent[0]!.split('\n')
    expect(lines).toEqual([
      t('ib-split-head-premarket', 'en', { name: 'Tq', ticker: 'TQQQ' }),
      t('ib-split-premarket', 'en', { lastDate: IB_PREV, lastClose: '$10.00', date: IB_TODAY, price: '$5.05' }),
      t('ib-split-answer', 'en'),
    ])
  })

  test('orders out at 04:30 with no price stored, the jump price at 05:00: held, the message has the cancel line with 04:30, the day is cancelled, nothing replaces the orders', async () => {
    const s = await holding()
    await sentOnLastClose(s, s.runId)
    s.price.value = JUMP
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.kinds()).toEqual(['morning', 'cancelled', 'paused'])
    expect(s.f.ib.logs.find((l) => l.kind === 'cancelled')!.delivery).toBe('telegram')
    expect(s.f.ib.cancels).toEqual([{ runId: s.runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect(s.sent).toHaveLength(1)
    const lines = s.sent[0]!.split('\n')
    expect(lines[2]).toBe(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(lines[3]).toBe(t('ib-split-cancel-list', 'en'))
    const stored = storedDaysOf(await s.f.repos.ibDayPlanRepo.forDates(s.runId, [IB_TODAY]))[0]!.orders!
    expect(stored.length).toBeGreaterThan(0)
    const cancel = renderIbDayCancelled({ name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, by: { cause: 'jump' }, orders: stored.map((o) => ({ ...o, remarks: [...o.remarks] })) }, 'en')
    expect(lines.slice(4, -1)).toEqual(cancel.split('\n').slice(1, -2))
    expect(lines.at(-1)).toBe(t('ib-split-answer', 'en'))
    expect(await s.pass('06:00')).toEqual(NONE)
    expect(s.sent).toHaveLength(1)
  })

  test('a price stored from the 04:00 candle at 10:03 holds the run, after 09:30 too', async () => {
    const s = await holding()
    s.at('10:03')
    s.candle(JUMP)
    const runs = await s.f.repos.ibRunRepo.list()
    await storePassPrices(s.deps, runs, runs, new Set())
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds[0]).toMatchObject({ splitTrigger: 'premarket', priceBefore: 100_000n, priceAfter: JUMP })
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(t('ib-split-premarket', 'en', { lastDate: IB_PREV, lastClose: '$10.00', date: IB_TODAY, price: '$5.05' }))
  })

  test('a run paused by the owner and one held by a closes hold this morning get no second hold and no message; the active one is held', async () => {
    const s = await holding()
    const owner = await addIbRun(s.f, 'TQQQ', 'T2')
    const closes = await addIbRun(s.f, 'TQQQ', 'T3')
    for (const id of [owner, closes]) await ibFill(s.f, id, 'buy', 10, 100_000n, IB_PREV)
    await s.f.repos.ibRunRepo.updateStatus(owner, 'paused', null)
    await s.f.repos.ibRunRepo.updateStatus(closes, 'paused', 'split-suspected')
    await s.f.repos.ibHoldRepo.insert({ runId: closes, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', splitTrigger: 'closes', priceBefore: 2_000_000n, priceAfter: 1_000_000n })
    s.price.value = JUMP
    expect(await s.pass('04:30')).toEqual({ ...NONE, paused: 2 })
    expect(s.f.ib.holds.filter((h) => h.runId === s.runId)).toHaveLength(1)
    expect(s.f.ib.holds.filter((h) => h.runId === owner)).toEqual([])
    expect(s.f.ib.holds.filter((h) => h.runId === closes)).toHaveLength(1)
    expect(s.f.ib.holds.find((h) => h.runId === closes)).toMatchObject({ splitTrigger: 'closes' })
    expect((await status(s)).status).toBe('paused')
    expect(await status(s, owner)).toMatchObject({ status: 'paused', holdReason: null })
    expect(s.sent.filter((m) => m.includes(t('ib-split-premarket', 'en', { lastDate: IB_PREV, lastClose: '$10.00', date: IB_TODAY, price: '$5.05' })))).toHaveLength(1)
  })

  test('a run created with " tqqq " is held for a TQQQ reference', async () => {
    const s = await premarketSetup()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    const spaced = await s.f.repos.ibRunRepo.create(ibRunInput(' tqqq ', 'T2'))
    await ibFill(s.f, spaced, 'buy', 10, 100_000n, IB_PREV)
    s.at('04:30')
    s.f.ib.refs.push({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: null })
    expect(await holdSplitJumps(envOf(s), 'TQQQ', await s.f.repos.ibRunRepo.list())).toEqual([spaced])
    expect((await status(s, spaced)).status).toBe('paused')
  })

  test('a run with an open expected split is not held, and the calendar is read once, for the jump only', async () => {
    const s = await holding()
    s.at('04:30')
    s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
    const list = s.f.repos.splitCalendarRepo.listForTicker
    let reads = 0
    s.f.repos.splitCalendarRepo.listForTicker = async (ticker) => { reads++; return list(ticker) }
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    s.f.ib.refs.push({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: null })
    expect(await holdSplitJumps(envOf(s), 'TQQQ', [run])).toEqual([])
    expect(reads).toBe(1)
    expect((await status(s)).status).toBe('active')
    expect(s.f.ib.holds).toEqual([])
    expect(s.sent).toEqual([])
    s.f.ib.refs.splice(0, 1, { ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: null })
    reads = 0
    expect(await holdSplitJumps(envOf(s), 'TQQQ', [run])).toEqual([])
    expect(reads).toBe(0)
  })

  test('after 16:00 the order day is not today: the run is not held', async () => {
    const s = await holding()
    s.at('17:00')
    s.f.ib.refs.push({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: null })
    expect(await holdSplitJumps(envOf(s), 'TQQQ', [(await s.f.repos.ibRunRepo.get(s.runId))!])).toEqual([])
    expect((await status(s)).status).toBe('active')
  })
})
