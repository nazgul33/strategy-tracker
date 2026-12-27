import { describe, expect, test } from 'bun:test'
import { BAR_NOTICE_DAY } from '../src/wire/price-bars-notice'
import { candle } from './price-bar-fixture'
import { DAY, FOUR_33, NINE_03, WED, at, setup } from './price-bars-job-fixture'
import { quietly } from './split-recorder-fixture'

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
      'Price candles are behind for AAA: nothing new was stored for the last trading day. The app tries again every 30 minutes; the Settings page shows each ticker\'s state.',
    ])
    expect(t.f.notifications).toHaveLength(1)
    expect(t.f.notifications[0]).toMatchObject({ runId: null, chatId: 'c1' })
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)

    t.clock.now = at('09:33', '2026-12-17')
    await t.run()
    expect(t.sent).toHaveLength(2)
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe('2026-12-17')
  })

  test('no message and no mark of the day when every ticker is ok or backfilling', async () => {
    const t = await setup({ now: NINE_03, owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA', '2026-12-15')
    await t.run()
    expect(t.sent).toEqual([])
    expect(t.f.notifications).toEqual([])
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()
  })

  test('a ticker that never gets a first candle is reported on the first day (it is no longer backfilling for ever), whether its run failed or had nothing to store', async () => {
    const t = await setup({ now: NINE_03, owner: ['AAA', 'YYY', 'ZZZ'] })
    await seed(t, 'AAA', '2026-12-15')
    await seed(t, 'YYY', null)
    t.script.silent.add('YYY')
    t.script.answers.set('ZZZ', 'failed')
    await quietly(() => t.run())
    expect(t.sent).toEqual(['No price candles have been fetched yet for YYY, ZZZ. The Settings page shows why; the app tries again every 30 minutes.'])
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('a ticker whose fetches fail for weeks is reported every trading day, also after its backfill mark has been cleared as stale', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-08')
    t.bars.tickerRows.get('AAA')!.backfilled30mAt = FOUR_33.getTime() - 30 * DAY
    t.script.answers.set('AAA', 'failed')
    // Wed 16, Thu 17, Fri 18 and Mon 21: two runs each, the second after the mark has been cleared
    for (const day of ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21']) {
      for (const time of ['09:33', '15:03']) {
        t.clock.now = at(time, day)
        await quietly(() => t.run())
      }
    }
    expect(await t.markOf('AAA')).toBeNull()
    expect(t.sent).toHaveLength(4)
    for (const m of t.sent) expect(m).toStartWith('Price candles are behind for AAA:')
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

  test('a ticker held for changed terms is named in the second text, from the hold the repository keeps', async () => {
    const t = await setup({ now: FOUR_33, owner: ['AAA'] })
    await seed(t, 'AAA', '2026-12-15')
    t.script.answers.set('AAA', 'terms-changed')
    await t.run()
    expect(t.sent).toEqual([
      'Price candles for AAA are not being stored: the provider\'s prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page ("Needs your decision").',
    ])
  })

  test('a ticker only a simulation keeps is named neither as behind nor as without candles; one of the owner\'s list still is', async () => {
    const t = await setup({ now: FOUR_33, owner: ['OWN'] })
    await seed(t, 'OWN', '2026-12-10')
    for (const tk of ['SIMB', 'SIMN']) {
      await t.bars.priceBarRepo.tickers.useForSim(tk, WED)
      await t.bars.priceBarRepo.tickers.markBackfilled(tk, '30m')
      await t.bars.priceBarRepo.tickers.markBackfilled(tk, '1h')
    }
    t.bars.rows.push({ ...candle('2026-12-10', 0), ticker: 'SIMB', barSize: '30m' })
    for (const tk of ['OWN', 'SIMB', 'SIMN']) t.script.silent.add(tk)
    await t.run()
    expect(t.bars.tickerRows.get('SIMB')!.source).toBe('sim')
    expect(t.sent).toEqual([
      'Price candles are behind for OWN: nothing new was stored for the last trading day. The app tries again every 30 minutes; the Settings page shows each ticker\'s state.',
    ])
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
  // [case, now, the newest candle that is not behind, the one that is]
  test.each([
    ['a Monday: the Friday', at('09:33', MON), '2026-12-11', '2026-12-10'],
    ['the Tuesday after the holiday Monday of 18 January 2027: the Friday', at('09:33', '2027-01-19'), '2027-01-15', '2027-01-14'],
    ['the first trading day after Christmas: the Thursday', at('09:33', '2026-12-28'), '2026-12-24', '2026-12-23'],
  ])('%s is the last finished day', async (_, now, current, old) => {
    const t = await setup({ now, owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA', current)
    await seed(t, 'BBB', old)
    t.script.silent.add('AAA')
    t.script.silent.add('BBB')
    await t.run()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain('behind for BBB:')
  })
})
