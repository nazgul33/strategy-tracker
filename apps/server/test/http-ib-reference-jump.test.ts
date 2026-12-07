import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { t } from '@st/telegram/i18n'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const DAY = '2026-12-08'
const PREV = '2026-12-07'
const SIX = '2026-12-08T11:00:00Z' // 06:00 New York
const JUMP = 50_500n // $5.05 against the last close of $10.00

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

/** A run holding 10 shares bought at the last close; the provider answers `price.value` as the pre-market price. */
async function holding(at = SIX) {
  const calls: string[] = []
  const price = { value: JUMP as bigint | null }
  const s = await ibSetup(at, {
    askSplits: async () => false,
    fetchPreMarketPrice: async (ticker) => { calls.push(`price:${ticker}`); return price.value },
    morningIdle: async () => {},
  })
  const id = await newIbRun(s, { costPpm: 0 })
  startCycleOn(s, id, PREV)
  await seedClose(s, 'TQQQ', PREV, 100_000n)
  await seedIbFill(s, id, 'buy', 10, 100_000n, PREV)
  return { s, id, calls, price }
}
const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
const holdMessages = (s: IbSetup) => s.f.sent.filter((m) => m.text.includes(t('ib-split-head-premarket', 'en', { name: 'ib', ticker: 'TQQQ' })))

/** The orders the 04:30 pass would have sent on the last close, as a `morning` row. */
async function sentAtMorning(s: IbSetup, id: number): Promise<void> {
  const { plan } = await detail(s, id)
  await s.f.repos.ibDayLogRepo.insert({
    runId: id, tradeDate: DAY, kind: 'morning', engineVersion: IB_ENGINE_VERSION, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1 }), ordersJson: JSON.stringify(plan.orders),
    at: Date.parse(`${DAY}T04:30:00-05:00`) / 1000,
  })
}

describe('the reference route and a jump price', () => {
  test('the button stores a jump price: { outcome: split-held, resent: false }, the run is held, the message sent', async () => {
    const { s, id } = await holding()
    expect(await s.req('POST', `/api/ib/runs/${id}/reference`)).toEqual({ status: 200, body: { outcome: 'split-held', resent: false, delivered: false } })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: DAY, price: JUMP, source: 'premarket' }])
    expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds).toMatchObject([{ runId: id, fromDate: DAY, toDate: null, splitTrigger: 'premarket', priceBefore: 100_000n, priceAfter: JUMP }])
    expect(s.f.sent).toHaveLength(1)
    expect(holdMessages(s)).toHaveLength(1)
    expect(s.f.sent[0]!.text).not.toContain('cancel them')
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['paused'])
  })

  test('orders sent at 04:30: the hold message says to cancel them, and no replacement goes out', async () => {
    const { s, id } = await holding()
    await sentAtMorning(s, id)
    expect(await s.req('POST', `/api/ib/runs/${id}/reference`)).toEqual({ status: 200, body: { outcome: 'split-held', resent: false, delivered: false } })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning', 'paused'])
  })

  test('a price that is no jump answers as before', async () => {
    const { s, id, price } = await holding()
    price.value = 101_000n
    expect(await s.req('POST', `/api/ib/runs/${id}/reference`)).toEqual({ status: 200, body: { outcome: 'stored', resent: false, delivered: false } })
    expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'active' })
    expect(s.f.sent).toEqual([])
  })

  test('another run on the ticker with no shares is not held by the press', async () => {
    const { s, id } = await holding()
    const flat = await newIbRun(s, { name: 'flat', costPpm: 0 })
    expect(await s.req('POST', `/api/ib/runs/${flat}/reference`)).toEqual({ status: 200, body: { outcome: 'stored', resent: false, delivered: false } })
    expect(await s.f.repos.ibRunRepo.get(flat)).toMatchObject({ status: 'active' })
    expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(holdMessages(s)).toHaveLength(1)
  })
})

describe('the reference route and a fractional price', () => {
  test('the button stores 8.00 against the last close 10.00: one ib-split-fraction message, nothing held, a second press tells nothing', async () => {
    const { s, id, price } = await holding()
    price.value = 80_000n
    expect(await s.req('POST', `/api/ib/runs/${id}/reference`)).toEqual({ status: 200, body: { outcome: 'stored', resent: false, delivered: false } })
    expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.sent.map((m) => m.text)).toEqual([
      t('ib-split-fraction', 'en', { ticker: 'TQQQ', num: 5, den: 4, date: DAY, before: '$10.00', after: '$8.00', runs: `#${id} ib` }),
    ])
    expect(s.f.ib.notices).toEqual([{ runId: id, tradeDate: DAY, kind: 'split-fraction' }])
    await s.req('POST', `/api/ib/runs/${id}/reference`)
    expect(s.f.sent).toHaveLength(1)
  })
})

describe('a resume and a dateless no split', () => {
  test('a resume on the order day after the price was stored holds the run; the answer is { ok: true }', async () => {
    const { s, id } = await holding()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: JUMP, source: 'premarket' })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 200, body: { ok: true } })
    expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds.filter((h) => h.splitTrigger === 'premarket')).toHaveLength(1)
    expect(holdMessages(s)).toHaveLength(1)
  })

  test('a resume with no jump price changes nothing else', async () => {
    const { s, id } = await holding()
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 200, body: { ok: true } })
    expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.sent).toEqual([])
  })

  test('a dateless no split to a premarket hold is dated the hold\'s day; the plan is final at once on the stored price, sent differs', async () => {
    const { s, id } = await holding()
    await sentAtMorning(s, id)
    expect((await s.req('POST', `/api/ib/runs/${id}/reference`)).body).toEqual({ outcome: 'split-held', resent: false, delivered: false })
    expect(await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'none' })).toMatchObject({ status: 201 })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'none', effectiveOn: DAY }])
    expect(await s.f.repos.ibRunRepo.get(id)).toMatchObject({ status: 'active', holdReason: null })
    expect(await detail(s, id)).toMatchObject({ plan: { blocked: null, provisional: false, ref: { price: '50500', source: 'premarket' } }, sent: 'differs' })
  })
})
