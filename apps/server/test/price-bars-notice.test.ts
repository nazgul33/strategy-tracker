import { describe, expect, test } from 'bun:test'
import { BAR_NOTICE_DAY, barState } from '../src/wire/price-bars-notice'
import { candle } from './price-bar-fixture'
import { FOUR_33, NINE_03, WED, at, setup } from './price-bars-job-fixture'
import { quietly } from './split-recorder-fixture'

const row = (newestTradeDate30m: string | null, backfilled30m = true) => ({ backfilled30m, newestTradeDate30m })

describe('barState', () => {
  test('terms-changed when this run\'s outcome for the ticker was that, before any other state', () => {
    expect(barState(row('2026-12-15'), '2026-12-15', 'terms-changed')).toBe('terms-changed')
    expect(barState(row(null, false), '2026-12-15', 'terms-changed')).toBe('terms-changed')
  })

  test('backfilling while the 30-minute backfill is not marked, whatever the newest candle is', () => {
    expect(barState(row(null, false), '2026-12-15', undefined)).toBe('backfilling')
    expect(barState(row('2026-12-01', false), '2026-12-15', 'failed')).toBe('backfilling')
  })

  test('behind with no candle or a newest candle older than the last finished trading day; ok from that day on', () => {
    expect(barState(row(null), '2026-12-15', undefined)).toBe('behind')
    expect(barState(row('2026-12-14'), '2026-12-15', 'stored')).toBe('behind')
    expect(barState(row('2026-12-15'), '2026-12-15', 'stored')).toBe('ok')
    expect(barState(row('2026-12-16'), '2026-12-15', 'stored')).toBe('ok')
  })

  test('another held outcome does not change the state: the candles are judged by the days they hold', () => {
    expect(barState(row('2026-12-15'), '2026-12-15', 'split-pending')).toBe('ok')
    expect(barState(row('2026-12-10'), '2026-12-15', 'splits-changed')).toBe('behind')
    expect(barState(row('2026-12-10'), '2026-12-15', 'failed')).toBe('behind')
  })
})

const MON = '2026-12-14'

// a backfilled ticker whose newest candle is dated `newest` (its backfills marked, as an earlier run leaves them)
async function seed(t: Awaited<ReturnType<typeof setup>>, ticker: string, newest: string | null, source: 'run' | 'owner' = 'owner') {
  await t.bars.priceBarRepo.tickers.ensure(ticker, source)
  await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
  await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '1h')
  if (newest !== null) t.bars.rows.push({ ...candle(newest, 0), ticker, barSize: '30m' })
}

describe('the price candle notice, once a day', () => {
  test('a ticker that is behind gives one message on the first run, none on the other 33 runs of the day, and one again the next day', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-10')
    t.script.silent.add('AAA')

    for (let i = 0; i < 34; i++) {
      t.clock.now = new Date(FOUR_33.getTime() + i * 30 * 60 * 1000)
      expect(typeof (await t.run())).toBe('object')
    }
    expect(t.sent).toEqual([
      'Price candles are behind for AAA: nothing new was stored for the last trading day. The app tries again every 30 minutes.',
    ])
    expect(t.f.notifications).toHaveLength(1)
    expect(t.f.notifications[0]).toMatchObject({ runId: null, chatId: 'c1' })
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)

    t.clock.now = at('09:33', '2026-12-17')
    await t.run()
    expect(t.sent).toHaveLength(2)
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe('2026-12-17')
  })

  test('the provider failing for a whole day gives one message, naming the tickers in ticker order whatever the owner\'s list order is, joined by a comma', async () => {
    const t = await setup({ now: FOUR_33, owner: ['CCC', 'AAA', 'BBB'] })
    for (const tk of ['AAA', 'BBB', 'CCC']) await seed(t, tk, '2026-12-10')
    for (const tk of ['AAA', 'BBB']) t.script.silent.add(tk)
    t.script.throws.add('CCC')
    await quietly(async () => {
      for (let i = 0; i < 34; i++) {
        t.clock.now = new Date(FOUR_33.getTime() + i * 30 * 60 * 1000)
        await t.run()
      }
    })
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain('behind for AAA, BBB, CCC:')
  })

  test('no message and no mark of the day when every ticker is ok or backfilling', async () => {
    const t = await setup({ now: NINE_03, owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA', '2026-12-15')
    await t.run()
    expect(t.sent).toEqual([])
    expect(t.f.notifications).toEqual([])
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()
    // a ticker whose first fetch failed is only backfilling, however old its newest candle is: it is left alone too
    t.owner.list = ['AAA', 'BBB', 'ZZZ']
    t.script.answers.set('ZZZ', 'failed')
    await quietly(() => t.run())
    expect(t.sent).toEqual([])
  })

  test('a broadcast that recorded nothing does not mark the day, and the next run tries again', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-10')
    t.script.silent.add('AAA')
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    await quietly(() => t.run())
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()

    t.f.repos.notificationRepo.insert = insert
    t.clock.now = new Date(FOUR_33.getTime() + 30 * 60 * 1000)
    await t.run()
    expect(t.f.notifications).toHaveLength(1)
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
    await t.run()
    expect(t.f.notifications).toHaveLength(1)
  })

  test('a day whose settings cannot be read sends nothing, and the run still answers its counts', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-10')
    t.script.silent.add('AAA')
    t.f.repos.settingsRepo.getAll = async () => { throw new Error('settings down') }
    const { out } = await quietly(() => t.run())
    expect(out).toMatchObject({ tickers: 1 })
    expect(t.sent).toEqual([])
  })

  test('a day mark that cannot be written is logged, the run answers, and the next run sends the message again', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-10')
    t.script.silent.add('AAA')
    const set = t.f.repos.settingsRepo.set
    t.f.repos.settingsRepo.set = async () => { throw new Error('settings down') }
    const { out, logged } = await quietly(() => t.run())
    expect(out).toMatchObject({ tickers: 1 })
    expect(t.sent).toHaveLength(1)
    expect(t.f.notifications).toHaveLength(1)
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()
    expect(logged).toBe(1)

    t.f.repos.settingsRepo.set = set
    t.clock.now = new Date(FOUR_33.getTime() + 30 * 60 * 1000)
    await t.run()
    expect(t.sent).toHaveLength(2)
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('a status that cannot be read is logged, nothing is sent, and the run answers its counts', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-10')
    t.script.silent.add('AAA')
    t.priceBars.repo.status = async () => { throw new Error('status down') }
    const { out, logged } = await quietly(() => t.run())
    expect(out).toMatchObject({ tickers: 1 })
    expect(t.sent).toEqual([])
    expect(logged).toBe(1)
  })

  test('a message that cannot be sent to the chat is still recorded, so the day is marked', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-10')
    t.script.silent.add('AAA')
    t.deps.send = async () => { throw new Error('telegram down') }
    await quietly(() => t.run())
    expect(t.f.notifications).toHaveLength(1)
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('a ticker whose candles were held for terms-changed is named in the second text', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-15')
    t.script.answers.set('AAA', 'terms-changed')
    await t.run()
    expect(t.sent).toEqual([
      'Price candles for AAA are not being stored: the provider\'s prices changed like a stock split that is not recorded. Check the ticker for a split.',
    ])
  })

  test('both lines, behind first, when both states occur; the Korean texts when the digest language is ko', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA', 'BBB', 'CCC'] })
    t.deps.digestLang = 'en'
    await seed(t, 'AAA', '2026-12-10')
    await seed(t, 'BBB', '2026-12-15')
    await seed(t, 'CCC', '2026-12-10')
    t.script.silent.add('AAA')
    t.script.silent.add('CCC')
    t.script.answers.set('BBB', 'terms-changed')
    await t.run()
    expect(t.sent).toHaveLength(1)
    const lines = t.sent[0]!.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toStartWith('Price candles are behind for AAA, CCC:')
    expect(lines[1]).toStartWith('Price candles for BBB are not being stored')

    const k = await setup({ now: FOUR_33, owner: ['AAA'] })
    k.deps.digestLang = 'ko'
    await seed(k, 'AAA', '2026-12-10')
    k.script.silent.add('AAA')
    await k.run()
    expect(k.sent[0]).toContain('AAA')
    expect(k.sent[0]).not.toContain('Price candles')
  })

  test('a ticker the run did not collect (left off the owner\'s list) is not reported', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-15')
    await seed(t, 'OLD', '2026-11-01')
    await t.run()
    expect(t.sent).toEqual([])
  })
})

describe('the last finished trading day', () => {
  test('on a Monday a newest candle of the Friday is not behind, one of the Thursday is', async () => {
    const t = await setup({ now: at('09:33', MON), owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA', '2026-12-11')
    await seed(t, 'BBB', '2026-12-10')
    t.script.silent.add('AAA')
    t.script.silent.add('BBB')
    await t.run()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain('behind for BBB:')
  })

  test('the day after a holiday: the Monday of 18 January 2027 is a holiday, so on the Tuesday the Friday is the last finished day', async () => {
    const t = await setup({ now: at('09:33', '2027-01-19'), owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA', '2027-01-15')
    await seed(t, 'BBB', '2027-01-14')
    t.script.silent.add('AAA')
    t.script.silent.add('BBB')
    await t.run()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain('behind for BBB:')
  })

  test('the first trading day after Christmas: the Thursday before it is the last finished day', async () => {
    const t = await setup({ now: at('09:33', '2026-12-28'), owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA', '2026-12-24')
    await seed(t, 'BBB', '2026-12-23')
    t.script.silent.add('AAA')
    t.script.silent.add('BBB')
    await t.run()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain('behind for BBB:')
  })
})
