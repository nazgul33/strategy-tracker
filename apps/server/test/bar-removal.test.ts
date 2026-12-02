import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { runBarRemoval } from '../src/pipeline/bar-removal'
import { A_COST_PPM, DAY_ORDERS, assumedKit } from './ib-assumed-fixture'
import { quietly } from './split-recorder-fixture'
import { setup as setupDay } from './vr-day-fixture'

const NOON = (day: string) => new Date(`${day}T17:00:00Z`)
const TODAY = '2027-03-01'
const MESSAGE = (tickers: string, date: string) =>
  `The price candles of these unused tickers will be removed on ${date}, 7 days from now: ${tickers}. To keep a ticker's candles, start a run on it, add it to the list on the Settings page, or run a simulation on it.`

type Use = { simUsedOn?: string | null; usedOn?: string | null; removalToldOn?: string | null }

/** Active MR run `MRA`, active VR run `VRB` (paused unless `vr` says otherwise), the day's clock and the candle job's dependencies over the fake repository. */
async function setup(o: { today?: string; vrPaused?: boolean } = {}) {
  const clock = { day: o.today ?? TODAY }
  const day = await setupDay({ now: () => NOON(clock.day), today: () => clock.day }, { mr: 'MRA', vr: 'VRB' })
  const { f, deps } = day
  if (o.vrPaused !== false) await f.repos.vrRunRepo.updateStatus(day.vrId, 'paused')
  const settings = { values: {} as Record<string, string> }
  deps.priceBars = {
    repo: f.repos.priceBarRepo, settings: { getAll: async () => ({ ...settings.values }), set: async (k, v) => { settings.values[k] = v } },
    ownerTickers: async () => [], collect: async () => 'stored',
  }
  /** A ticker's row with the days a test sets, and a candle and a stored daily close of it. */
  const seed = async (ticker: string, use: Use) => {
    await f.repos.priceBarRepo.tickers.ensure(ticker, 'run')
    Object.assign(f.bars.tickerRows.get(ticker)!, { simUsedOn: null, usedOn: null, removalToldOn: null }, use)
    f.bars.rows.push({ startAt: 1_800_000_000, endAt: 1_800_001_800, tradeDate: '2027-01-04', session: 'regular', open: 1n, high: 1n, low: 1n, close: 1n, volume: 0n, ticker, barSize: '30m' })
    await f.repos.priceHistoryRepo.upsertMany([{ ticker, tradeDate: '2027-01-04', close: 10_000n }])
  }
  const row = (ticker: string) => f.bars.tickerRows.get(ticker)
  const run = () => runBarRemoval(deps)
  const ibRun = async (ticker: string, status: 'closed' | 'active' = 'closed') => {
    const id = await f.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 1_000_000), splits: 20, ticker, name: `I${ticker}`, costPpm: A_COST_PPM, startDate: '2027-02-01' })
    await f.repos.ibRunRepo.updateStatus(id, status, null)
    return { id, kit: assumedKit(f, id, ticker) }
  }
  return { ...day, settings, seed, row, run, ibRun, clock }
}

const logged = () => spyOn(console, 'log').mockImplementation(() => {})
afterEach(() => { for (const s of [console.log, console.error]) (s as { mockRestore?: () => void }).mockRestore?.() })

describe('runBarRemoval', () => {
  test('a ticker in use is stamped today and its telling is cleared', async () => {
    const t = await setup()
    t.settings.values.barTickers = 'own'
    const old = { usedOn: '2026-01-01', removalToldOn: '2027-02-01' }
    for (const ticker of ['MRA', 'VRB', 'OWN']) await t.seed(ticker, old)
    await t.seed('IDLE', { usedOn: '2027-02-20' })
    expect(await t.run()).toEqual({ inUse: 3, told: 0, removed: 0 })
    for (const ticker of ['MRA', 'VRB', 'OWN']) expect(t.row(ticker)).toMatchObject({ usedOn: TODAY, removalToldOn: null })
    expect(t.row('IDLE')).toMatchObject({ usedOn: '2027-02-20', removalToldOn: null })
  })

  test('an IB run of any status with days to settle or waiting rows keeps its ticker in use', async () => {
    const t = await setup()
    const days = await t.ibRun('IBP')
    await days.kit.fill('buy', 100, 315_000n, '2027-02-01')
    await days.kit.sent('2027-02-26', DAY_ORDERS)
    await days.kit.close('2027-02-26', 310_200n, 318_000n)
    const waiting = await t.ibRun('IBW')
    await waiting.kit.pending({ filledOn: '2027-02-26' })
    await t.ibRun('IBN')
    for (const ticker of ['IBP', 'IBW', 'IBN']) await t.seed(ticker, { usedOn: '2027-02-01' })
    await t.run()
    expect(t.row('IBP')!.usedOn).toBe(TODAY)
    expect(t.row('IBW')!.usedOn).toBe(TODAY)
    expect(t.row('IBN')!.usedOn).toBe('2027-02-01')
  })

  test('a row never stamped gets today and nothing else happens', async () => {
    const t = await setup()
    await t.seed('SOXL', {})
    expect(await t.run()).toEqual({ inUse: 2, told: 0, removed: 0 })
    expect(t.row('SOXL')).toMatchObject({ usedOn: TODAY, simUsedOn: null, removalToldOn: null })
    expect(t.sent).toEqual([])
    expect(t.f.bars.rows).toHaveLength(1)
  })

  test('53 days idle: one message with the exact text, and removal_told_on is written', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2027-01-07' })
    expect(await t.run()).toEqual({ inUse: 2, told: 1, removed: 0 })
    expect(t.sent).toEqual([MESSAGE('SOXL', '2027-03-08')])
    expect(t.f.notifications.map((n) => [n.runId, n.chatId, n.text])).toEqual([[null, 'c1', MESSAGE('SOXL', '2027-03-08')]])
    expect(t.row('SOXL')!.removalToldOn).toBe(TODAY)
  })

  test('several tickers idle for 53 days are told in one message, in ticker order, and each is marked', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2027-01-07' })
    await t.seed('AAPL', { usedOn: '2027-01-05' })
    await t.seed('KEEP', { usedOn: '2027-01-08' })
    expect(await t.run()).toEqual({ inUse: 2, told: 2, removed: 0 })
    expect(t.sent).toEqual([MESSAGE('AAPL, SOXL', '2027-03-08')])
    expect(t.row('AAPL')!.removalToldOn).toBe(TODAY)
    expect(t.row('SOXL')!.removalToldOn).toBe(TODAY)
    expect(t.row('KEEP')!.removalToldOn).toBeNull()
  })

  test('the message is in Korean when the digest language is', async () => {
    const t = await setup()
    t.deps.digestLang = 'ko'
    await t.seed('SOXL', { usedOn: '2027-01-07' })
    await t.run()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain('SOXL')
    expect(t.sent[0]).toContain('2027-03-08')
    expect(t.sent[0]).not.toContain('price candles')
  })

  test('a message that reached nobody leaves the row untold, and the next run tells again', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2027-01-07' })
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const { out } = await quietly(() => t.run())
    expect(out).toEqual({ inUse: 2, told: 0, removed: 0 })
    expect(t.row('SOXL')!.removalToldOn).toBeNull()
    t.f.repos.notificationRepo.insert = insert
    expect(await t.run()).toEqual({ inUse: 2, told: 1, removed: 0 })
    expect(t.row('SOXL')!.removalToldOn).toBe(TODAY)
  })

  test('a second run on the same day tells nothing more and removes nothing', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2027-01-07' })
    await t.run()
    expect(await t.run()).toEqual({ inUse: 2, told: 0, removed: 0 })
    expect(t.sent).toHaveLength(1)
    expect(t.row('SOXL')).toBeDefined()
    expect(t.f.bars.rows).toHaveLength(1)
  })

  test('7 days after the telling and 60 days idle: the candles and the row are gone, one log line, no message', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    const log = logged()
    expect(await t.run()).toEqual({ inUse: 2, told: 0, removed: 1 })
    expect(log.mock.calls).toEqual([['[price-bars] removed SOXL: unused since 2026-12-31']])
    expect(t.row('SOXL')).toBeUndefined()
    expect(t.f.bars.rows).toEqual([])
    expect(t.sent).toEqual([])
    expect(await t.f.repos.priceHistoryRepo.listForTicker('SOXL')).toHaveLength(1)
  })

  test('told, then in use again, then idle again: told again 53 days after the new last use', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2027-01-07' })
    await t.run()
    expect(t.row('SOXL')!.removalToldOn).toBe(TODAY)

    t.clock.day = '2027-03-02'
    t.settings.values.barTickers = 'SOXL'
    await t.run()
    expect(t.row('SOXL')).toMatchObject({ usedOn: '2027-03-02', removalToldOn: null })

    t.settings.values.barTickers = ''
    t.clock.day = '2027-04-23'
    await t.run()
    expect(t.sent).toHaveLength(1)
    t.clock.day = '2027-04-24'
    expect(await t.run()).toEqual({ inUse: 2, told: 1, removed: 0 })
    expect(t.sent).toHaveLength(2)
    expect(t.sent[1]).toBe(MESSAGE('SOXL', '2027-05-01'))
  })

  describe('a list that cannot be read stops the check with nothing stamped, told or removed', () => {
    const cases: [string, (t: Awaited<ReturnType<typeof setup>>) => Promise<void>][] = [
      ['the run list throws', async (t) => { t.f.repos.runRepo.list = async () => { throw new Error('db down') } }],
      ['the VR run list throws', async (t) => { t.f.repos.vrRunRepo.list = async () => { throw new Error('db down') } }],
      ['the IB run list throws', async (t) => { t.f.repos.ibRunRepo.list = async () => { throw new Error('db down') } }],
      ['the IB summaries throw', async (t) => {
        await t.ibRun('IBN')
        t.f.repos.ibPendingRepo.countPending = async () => { throw new Error('db down') }
      }],
      ['the settings throw', async (t) => { t.deps.priceBars!.settings.getAll = async () => { throw new Error('db down') } }],
      ['the stored barTickers is not a list', async (t) => { t.settings.values.barTickers = '###' }],
    ]
    test.each(cases)('%s', async (_name, break_) => {
      const t = await setup()
      await t.seed('IDLE', { usedOn: '2027-01-07' })
      await t.seed('GONE', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
      await t.seed('MRA', { usedOn: '2027-01-01' })
      await break_(t)
      const { out } = await quietly(() => t.run())
      expect(out).toBe('failed')
      expect(t.row('IDLE')).toMatchObject({ usedOn: '2027-01-07', removalToldOn: null })
      expect(t.row('GONE')).toMatchObject({ usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
      expect(t.row('MRA')).toMatchObject({ usedOn: '2027-01-01' })
      expect(t.sent).toEqual([])
      expect(t.f.bars.rows).toHaveLength(3)
    })
  })

  test('a notice that cannot be recorded names its kind: the kind reaches no stored row, only the failure line', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2027-01-07' })
    t.f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const error = spyOn(console, 'error').mockImplementation(() => {})
    await t.run()
    expect(error.mock.calls.map((c) => c.slice(0, 2))).toEqual([['[price-bars] removal notice failed:', 'price-bars-removal']])
  })

  test('status throwing answers failed with nothing stamped, told or removed', async () => {
    const t = await setup()
    await t.seed('IDLE', { usedOn: '2027-01-07' })
    await t.seed('GONE', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    t.f.repos.priceBarRepo.status = async () => { throw new Error('db down') }
    const { out } = await quietly(() => t.run())
    expect(out).toBe('failed')
    expect(t.row('IDLE')).toMatchObject({ usedOn: '2027-01-07', removalToldOn: null })
    expect(t.row('GONE')).toMatchObject({ usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    expect(t.sent).toEqual([])
    expect(t.f.bars.rows).toHaveLength(2)
  })

  test('a run whose ticker has a surrounding space and lower case keeps its candles in use', async () => {
    const t = await setup()
    await t.seed('SOXL', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    const list = t.f.repos.runRepo.list
    t.f.repos.runRepo.list = async () => (await list()).map((r) => (r.ticker === 'MRA' ? { ...r, ticker: ' soxl ' } : r))
    expect(await t.run()).toMatchObject({ removed: 0 })
    expect(t.row('SOXL')).toMatchObject({ usedOn: TODAY, removalToldOn: null })
    expect(t.f.bars.rows).toHaveLength(1)
  })

  test('a ticker that came into use between the first read and the removal is stamped and keeps its candles', async () => {
    const t = await setup()
    await t.seed('GONE', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    const getAll = t.deps.priceBars!.settings.getAll
    let reads = 0
    t.deps.priceBars!.settings.getAll = async () => ({ ...(await getAll()), ...(++reads > 1 ? { barTickers: 'GONE' } : {}) })
    const log = logged()
    expect(await t.run()).toEqual({ inUse: 2, told: 0, removed: 0 })
    expect(reads).toBe(2)
    expect(t.row('GONE')).toMatchObject({ usedOn: TODAY, removalToldOn: null })
    expect(t.f.bars.rows).toHaveLength(1)
    expect(log.mock.calls).toEqual([])
  })

  test('a simulation that used the ticker after the row was read leaves its candles and its row', async () => {
    const t = await setup()
    await t.seed('GONE', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    const remove = t.f.repos.priceBarRepo.remove
    t.f.repos.priceBarRepo.remove = async (ticker, expect) => {
      await t.f.repos.priceBarRepo.tickers.useForSim(ticker, TODAY)
      return remove(ticker, expect)
    }
    const log = logged()
    expect(await t.run()).toEqual({ inUse: 2, told: 0, removed: 0 })
    expect(t.row('GONE')).toMatchObject({ simUsedOn: TODAY, removalToldOn: null })
    expect(t.f.bars.rows).toHaveLength(1)
    expect(log.mock.calls).toEqual([])
  })

  test('the second in-use read throwing removes nothing of that ticker and the others go on', async () => {
    const t = await setup()
    await t.seed('GONE', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    await t.seed('IDLE', { usedOn: '2027-01-07' })
    const getAll = t.deps.priceBars!.settings.getAll
    let reads = 0
    t.deps.priceBars!.settings.getAll = async () => { if (++reads > 1) throw new Error('db down'); return getAll() }
    const log = logged()
    const { out, logged: errors } = await quietly(() => t.run())
    expect(out).toEqual({ inUse: 2, told: 1, removed: 0 })
    expect(errors).toBe(1)
    expect(t.row('GONE')).toMatchObject({ usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    expect(t.f.bars.rows).toHaveLength(2)
    expect(t.row('IDLE')!.removalToldOn).toBe(TODAY)
    expect(log.mock.calls).toEqual([])
  })

  test('a ticker whose removal throws is logged and the others go on', async () => {
    const t = await setup()
    await t.seed('AAA', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    await t.seed('BBB', { usedOn: '2026-12-31', removalToldOn: '2027-02-22' })
    const remove = t.f.repos.priceBarRepo.remove
    t.f.repos.priceBarRepo.remove = async (ticker, expect) => { if (ticker === 'AAA') throw new Error('db down'); return remove(ticker, expect) }
    const log = logged()
    const { out, logged: errors } = await quietly(() => t.run())
    expect(out).toEqual({ inUse: 2, told: 0, removed: 1 })
    expect(errors).toBe(1)
    expect(t.row('AAA')).toBeDefined()
    expect(t.row('BBB')).toBeUndefined()
    expect(log.mock.calls).toEqual([['[price-bars] removed BBB: unused since 2026-12-31']])
  })

  test('without priceBars the answer is off', async () => {
    const t = await setup()
    t.deps.priceBars = undefined
    expect(await t.run()).toBe('off')
  })
})
