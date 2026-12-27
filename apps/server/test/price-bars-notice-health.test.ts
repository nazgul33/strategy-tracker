import { describe, expect, spyOn, test } from 'bun:test'
import { BAR_NOTICE_DAY } from '../src/wire/price-bars-notice'
import { candle } from './price-bar-fixture'
import { FOUR_33, WED, at, setup as setupJob } from './price-bars-job-fixture'
import { quietly } from './split-recorder-fixture'
import { setup as setupCalendar } from './split-decisions-notice-fixture'

const FAILING = (tickers: string) => `Fetching price candles keeps failing for ${tickers} (four runs or more in a row). The stored candles are kept and the app tries again every 30 minutes; the Settings page shows why.`
const RELEASED = (tickers: string) => `Price candles are stored again for ${tickers}: the provider's prices agree with the stored candles.`

type Job = Awaited<ReturnType<typeof setupJob>>
const setup = (o: Parameters<typeof setupJob>[0]) => setupJob({ now: FOUR_33, ...o })

// a ticker as an earlier run leaves it: backfilled, its newest candle on the last finished trading day (2026-12-15), and `streak` runs failed in a row
async function seed(t: Job, ticker: string, streak = 0) {
  await t.bars.priceBarRepo.tickers.ensure(ticker, 'owner')
  await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
  await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '1h')
  t.bars.rows.push({ ...candle('2026-12-15', 0), ticker, barSize: '30m' })
  t.bars.tickerRows.get(ticker)!.failStreak = streak
}

// a ticker only a simulation keeps, in the same state
async function seedSim(t: Job, ticker: string, streak = 0) {
  await t.bars.priceBarRepo.tickers.useForSim(ticker, WED)
  await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '30m')
  await t.bars.priceBarRepo.tickers.markBackfilled(ticker, '1h')
  t.bars.rows.push({ ...candle('2026-12-15', 0), ticker, barSize: '30m' })
  t.bars.tickerRows.get(ticker)!.failStreak = streak
}

const releasedAt = (t: Job, ticker: string) => t.bars.tickerRows.get(ticker)!.releasedAt ?? null

describe('the daily candle notice: failing tickers', () => {
  test('one bars-failing line names a ticker of the run with a streak of 4; a sim ticker is not named', async () => {
    const t = await setup({ owner: ['CCC', 'BBB', 'AAA'] }) // the line is in ticker order, not the list's
    await seed(t, 'AAA', 3) // this run's failure is its fourth
    await seed(t, 'BBB', 5)
    await seed(t, 'CCC', 2) // its third: not yet
    await seedSim(t, 'SIMX', 9)
    for (const tk of ['AAA', 'BBB', 'CCC', 'SIMX']) t.script.answers.set(tk, 'failed')
    await quietly(() => t.run())
    expect(t.sent).toEqual([FAILING('AAA, BBB')])
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('a failing sim ticker alone is not worth a message', async () => {
    const t = await setup({ owner: ['AAA'] })
    await seedSim(t, 'SIMX', 9)
    t.script.answers.set('SIMX', 'failed')
    await quietly(() => t.run())
    expect(t.sent).toEqual([])
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()
  })
})

describe('the daily candle notice: recovered tickers', () => {
  test('a released ticker is named once: the next day it is not named again', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA')
    await seed(t, 'BBB')
    await t.bars.priceBarRepo.tickers.release('AAA')
    expect(releasedAt(t, 'AAA')).not.toBeNull()
    await t.run()
    expect(t.sent).toEqual([RELEASED('AAA')])
    expect(releasedAt(t, 'AAA')).toBeNull()

    t.clock.now = at('09:33', '2026-12-17')
    await t.run()
    expect(t.sent).toHaveLength(1)
  })

  test('no copy recorded (a failing notification insert) keeps the stamp: named again the next day', async () => {
    const t = await setup({ owner: ['AAA'] })
    await seed(t, 'AAA')
    await t.bars.priceBarRepo.tickers.release('AAA')
    const stamp = releasedAt(t, 'AAA')

    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    await quietly(() => t.run())
    t.f.repos.notificationRepo.insert = insert
    expect(releasedAt(t, 'AAA')).toBe(stamp)
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()

    t.sent.length = 0 // the failed insert still sent the message; the next day names the release again
    t.clock.now = at('09:33', '2026-12-17')
    await t.run()
    expect(t.sent).toEqual([RELEASED('AAA')])
    expect(releasedAt(t, 'AAA')).toBeNull()
  })

  test('with no allowed chat the web-only copy is a recorded copy: the release is told there and cleared', async () => {
    const t = await setup({ owner: ['AAA'] })
    await seed(t, 'AAA')
    await t.bars.priceBarRepo.tickers.release('AAA')
    t.deps.allowedChatIds = []
    await t.run()
    expect(t.sent).toEqual([])
    expect(t.f.notifications.map((n) => [n.chatId, n.text])).toEqual([['web', RELEASED('AAA')]])
    expect(releasedAt(t, 'AAA')).toBeNull()
  })

  test('a stamp changed between the read and the clear is kept', async () => {
    const t = await setup({ owner: ['AAA'] })
    await seed(t, 'AAA')
    await t.bars.priceBarRepo.tickers.release('AAA')
    const read = releasedAt(t, 'AAA')!
    const cleared: Array<[string, number]> = []
    const clear = t.bars.priceBarRepo.tickers.clearReleased
    t.bars.priceBarRepo.tickers.clearReleased = async (ticker, stamp) => {
      cleared.push([ticker, stamp])
      t.bars.tickerRows.get('AAA')!.releasedAt = read + 5_000 // held and released again in between
      await clear(ticker, stamp)
    }
    await t.run()
    expect(cleared).toEqual([['AAA', read]])
    expect(releasedAt(t, 'AAA')).toBe(read + 5_000)
    expect(t.sent).toEqual([RELEASED('AAA')])
  })

  test('a failing clear is logged and the other releases are still cleared', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    await seed(t, 'AAA')
    await seed(t, 'BBB')
    await t.bars.priceBarRepo.tickers.release('AAA')
    await t.bars.priceBarRepo.tickers.release('BBB')
    const clear = t.bars.priceBarRepo.tickers.clearReleased
    t.bars.priceBarRepo.tickers.clearReleased = async (ticker, stamp) => {
      if (ticker === 'AAA') throw new Error('database down')
      await clear(ticker, stamp)
    }
    const error = spyOn(console, 'error').mockImplementation(() => {})
    let logged: unknown[] = []
    try { await t.run() } finally { logged = error.mock.calls.map((c) => c[0]); error.mockRestore() }
    expect(logged).toEqual(['[price-bars] notice failed:'])
    expect(releasedAt(t, 'AAA')).not.toBeNull()
    expect(releasedAt(t, 'BBB')).toBeNull()
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('a sim ticker is named on the release line', async () => {
    const t = await setup({ owner: ['AAA'] })
    await seed(t, 'AAA')
    await seedSim(t, 'SIMX')
    await t.bars.priceBarRepo.tickers.release('SIMX')
    await t.run()
    expect(t.sent).toEqual([RELEASED('SIMX')])
    expect(releasedAt(t, 'SIMX')).toBeNull()
  })

  test('a held ticker is not named as released', async () => {
    const t = await setup({ owner: ['AAA'] })
    await seed(t, 'AAA')
    await t.bars.priceBarRepo.tickers.release('AAA')
    t.bars.tickerRows.get('AAA')!.heldAt = FOUR_33.getTime() // held again after the release, the stamp left in place
    t.script.answers.set('AAA', 'terms-changed')
    await t.run()
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).not.toContain('stored again')
  })
})

// every line of the message but the refusal
async function everyLine(lang: 'en' | 'ko') {
  const t = await setupCalendar({ owner: ['AAA', 'FFF', 'BBB', 'CCC', 'DDD', 'EEE', 'GGG'], readAt: '2026-12-12T09:15:00.000Z', lang })
  await t.seed('AAA', '2026-12-10')
  t.script.silent.add('AAA')
  await t.seed('FFF')
  t.bars.tickerRows.get('FFF')!.failStreak = 3
  t.script.answers.set('FFF', 'failed')
  await t.hold('BBB', null, null)
  await t.hold('CCC')
  t.entry('CCC', '2026-12-15')
  await t.seed('DDD', null)
  t.script.answers.set('DDD', 'failed')
  await t.seed('EEE')
  t.entry('EEE', '2026-12-10')
  await t.seed('GGG')
  await t.bars.priceBarRepo.tickers.release('GGG')
  await quietly(() => t.run())
  return t.sent[0]!.split('\n')
}

describe('the daily candle notice: the order of the lines', () => {
  test('the lines in order: behind, failing, terms-changed, explained, no-candles, decisions, released, the calendar not read', async () => {
    const lines = await everyLine('en')
    expect(lines.map((l) => l.slice(0, 30))).toEqual([
      'Price candles are behind for A',
      'Fetching price candles keeps f',
      'Price candles for BBB are not ',
      'Price candles for CCC wait for',
      'No price candles have been fet',
      'Waiting for your decision on t',
      'Price candles are stored again',
      'The split calendar could not b',
    ])
    expect(lines[1]).toBe(FAILING('FFF'))
    expect(lines[6]).toBe(RELEASED('GGG'))
  })

  test('the Korean texts when the digest language is ko', async () => {
    const lines = await everyLine('ko')
    expect(lines.map((l) => /[가-힣]/.test(l) && !l.includes('{'))).toEqual(Array(8).fill(true))
    expect(['AAA', 'FFF', 'BBB', 'CCC', 'DDD', 'EEE (calendar)', 'GGG'].map((ticker, i) => lines[i]!.includes(ticker))).toEqual(Array(7).fill(true))
    expect(lines[1]).toBe('가격 캔들 가져오기가 계속 실패하는 종목: FFF (네 번 이상 연속). 저장된 캔들은 그대로 두고 앱이 30분마다 다시 시도하며, 이유는 설정 페이지에서 볼 수 있습니다.')
    expect(lines[6]).toBe('다시 가격 캔들을 저장하는 종목: GGG. 가격 제공처의 가격이 저장된 캔들과 다시 일치합니다.')
  })
})
