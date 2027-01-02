import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { testJumpNow } from '../src/wire/split-jump'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, ibRunInput } from './ib-day-fixture'
import { premarketSetup, sentOnLastClose } from './ib-premarket-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const JUMP = 50_500n // $5.05 against the last close of $10.00: a 2-for-1 split band
const FILLED = t('split-pause-filled', 'en')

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
  s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  return s
}
type Setup = Awaited<ReturnType<typeof holding>>
const status = async (s: Setup, id = s.runId) => (await s.f.repos.ibRunRepo.get(id))!
const head = (id: number, name: string, ticker = 'TQQQ') => t('split-pause-head-jump', 'en', {
  ticker, id, name, before: '10.00', beforeOn: IB_PREV, after: '5.05', afterOn: `${IB_TODAY}, 04:30`, ratio: '2 for 1', day: IB_TODAY,
})

describe('the IB passes pause a run when the pre-market price moved like a split', () => {
  test('04:30 with a jump price: the look stores it and pauses the run before planning, with one message that has nothing to cancel', async () => {
    const s = await holding()
    s.price.value = JUMP
    expect(await s.pass('04:30')).toEqual({ ...NONE, paused: 1 })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds).toHaveLength(1)
    expect(s.f.ib.holds[0]).toMatchObject({ runId: s.runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', splitTrigger: 'premarket', priceBefore: 100_000n, priceAfter: JUMP })
    expect(s.kinds()).toEqual(['paused'])
    expect(s.sent.map((m) => m.split('\n'))).toEqual([[head(s.runId, 'Tq'), t('split-pause-ib-enter', 'en')]])
  })

  test('orders out at 04:30 with no price stored, the jump price at 05:00: paused, the day cancelled, one message that lists the orders', async () => {
    const s = await holding()
    await sentOnLastClose(s, s.runId)
    s.price.value = JUMP
    // the day is cancelled, so the pass has nothing of its own to count
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.kinds()).toEqual(['morning', 'cancelled'])
    expect(s.f.ib.logs.find((l) => l.kind === 'cancelled')!.delivery).toBe('telegram')
    expect(s.f.ib.cancels).toEqual([{ runId: s.runId, tradeDate: IB_TODAY, by: { cause: 'split', splitOn: IB_TODAY } }])
    expect(s.sent).toHaveLength(1)
    const lines = s.sent[0]!.split('\n')
    expect(lines).toHaveLength(4)
    expect(lines[1]).toStartWith('Cancel at the broker, if they are still there: ')
    expect(lines.slice(2)).toEqual([FILLED, t('split-pause-ib-enter', 'en')])
    await s.pass('06:00')
    expect(s.sent).toHaveLength(1)
  })

  test('a price stored from the 04:00 candle at 10:03 pauses the run, after 09:30 too', async () => {
    const s = await holding()
    s.at('10:03')
    s.candle(JUMP)
    await testJumpNow(pauseDepsOf(s.deps), 'TQQQ')
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(await status(s)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds[0]).toMatchObject({ splitTrigger: 'premarket', priceBefore: 100_000n, priceAfter: JUMP })
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(head(s.runId, 'Tq'))
  })

  test('a run he paused himself gets the split hold beside his; one already held for the jump gets no second hold', async () => {
    const s = await holding()
    const owner = await addIbRun(s.f, 'TQQQ', 'T2')
    const held = await addIbRun(s.f, 'TQQQ', 'T3')
    for (const id of [owner, held]) await ibFill(s.f, id, 'buy', 10, 100_000n, IB_PREV)
    await s.f.repos.ibRunRepo.updateStatus(owner, 'paused', null)
    await s.f.repos.ibHoldRepo.insert({ runId: owner, fromDate: IB_PREV, toDate: null, reason: 'owner' })
    await s.f.repos.ibRunRepo.updateStatus(held, 'paused', 'split-suspected')
    await s.f.repos.ibHoldRepo.insert({ runId: held, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected', splitTrigger: 'closes', priceBefore: 2_000_000n, priceAfter: 1_000_000n })
    s.price.value = JUMP
    expect(await s.pass('04:30')).toEqual({ ...NONE, paused: 3 })
    const holdsOf = (id: number) => s.f.ib.holds.filter((h) => h.runId === id).map((h) => h.reason)
    expect(holdsOf(s.runId)).toEqual(['split-suspected'])
    expect(holdsOf(owner)).toEqual(['owner', 'split-suspected'])
    expect(holdsOf(held)).toEqual(['split-suspected'])
    expect(s.f.ib.holds.find((h) => h.runId === held)).toMatchObject({ splitTrigger: 'closes' })
    expect(await status(s, owner)).toMatchObject({ status: 'paused' })
    expect(s.sent.filter((m) => m.includes('A price check compared TQQQ'))).toHaveLength(3)
  })

  test('a run created with " tqqq " is paused for a TQQQ reference', async () => {
    const s = await premarketSetup()
    s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'closed', null)
    const spaced = await s.f.repos.ibRunRepo.create(ibRunInput(' tqqq ', 'T2'))
    await ibFill(s.f, spaced, 'buy', 10, 100_000n, IB_PREV)
    s.at('04:30')
    s.f.ib.refs.push({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: JUMP, source: 'premarket', pricedAt: null })
    await testJumpNow(pauseDepsOf(s.deps), 'TQQQ')
    expect((await status(s, spaced)).status).toBe('paused')
  })
})
