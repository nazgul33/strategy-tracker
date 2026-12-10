import { describe, it, expect } from 'bun:test'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle, startOf } from './price-bar-fixture'

const split = (numerator: number, denominator: number, effectiveOn = '2026-12-15') => ({ ticker: 'aaa', effectiveOn, numerator, denominator })

function setup() {
  const f = makePriceBarFakes()
  const closes = () => f.rows.map((r) => r.close)
  return { ...f, closes }
}

describe('price bar repository (fakes)', () => {
  it('writes a bar of today over a stored one and leaves an earlier day\'s, adding the missing ones', async () => {
    const { priceBarRepo, rows } = setup()
    await priceBarRepo.store('aaa', '30m', [candle('2026-12-14', 0), candle('2026-12-15', 0)], '2026-12-15', '')
    const out = await priceBarRepo.store('AAA', '30m', [candle('2026-12-14', 0, { close: 9n }), candle('2026-12-14', 1, { close: 8n }), candle('2026-12-15', 0, { close: 7n })], '2026-12-15', '')
    expect(out).toBe('stored')
    expect(rows.map((r) => [r.ticker, r.startAt, r.close])).toEqual([['AAA', startOf('2026-12-14', 0), 200_000n], ['AAA', startOf('2026-12-15', 0), 7n], ['AAA', startOf('2026-12-14', 1), 8n]])
  })

  it('keeps the two sizes apart', async () => {
    const { priceBarRepo, rows } = setup()
    await priceBarRepo.store('AAA', '30m', [candle('2026-12-15', 0)], '2026-12-15', '')
    await priceBarRepo.store('AAA', '1h', [candle('2026-12-15', 0, { close: 5n })], '2026-12-15', '')
    expect(rows.map((r) => [r.barSize, r.close])).toEqual([['30m', 200_000n], ['1h', 5n]])
  })

  it('answers splits-changed and writes nothing when the expected splits are not the recorded ones', async () => {
    const { priceBarRepo, priceSplitRepo, rows } = setup()
    await priceSplitRepo.record(split(2, 1, '2026-12-10'), [])
    await priceSplitRepo.recordOwner(split(3, 2, '2026-12-11'))
    expect(await priceBarRepo.providerSplitsKey('AAA')).toBe('2026-12-10:2/1')
    expect(await priceBarRepo.store('AAA', '30m', [candle('2026-12-15', 0)], '2026-12-15', '')).toBe('splits-changed')
    expect(rows).toEqual([])
    expect(await priceBarRepo.store('AAA', '30m', [candle('2026-12-15', 0)], '2026-12-15', '2026-12-10:2/1')).toBe('stored')
    expect(rows).toHaveLength(1)
  })

  it('lists the provider splits oldest first', async () => {
    const { priceBarRepo, priceSplitRepo } = setup()
    expect(await priceBarRepo.providerSplitsKey('AAA')).toBe('')
    await priceSplitRepo.record(split(3, 2, '2026-12-10'), [])
    await priceSplitRepo.record(split(1, 10, '2026-06-01'), [])
    expect(await priceBarRepo.providerSplitsKey('aaa')).toBe('2026-06-01:1/10,2026-12-10:3/2')
  })

  it('answers closesOn, newestStart and status for two tickers and both sizes', async () => {
    const { priceBarRepo } = setup()
    await priceBarRepo.tickers.ensure('AAA', 'run')
    await priceBarRepo.tickers.ensure('BBB', 'owner')
    await priceBarRepo.tickers.markBackfilled('AAA', '30m')
    await priceBarRepo.store('AAA', '30m', [candle('2026-12-14', 0, { close: 11n }), candle('2026-12-14', 1, { close: 12n }), candle('2026-12-15', 0, { close: 13n })], '2026-12-15', '')
    await priceBarRepo.store('AAA', '1h', [candle('2026-12-15', 0, { close: 21n })], '2026-12-15', '')
    await priceBarRepo.store('BBB', '1h', [candle('2026-12-10', 0), candle('2026-12-11', 0)], '2026-12-15', '')

    expect([...await priceBarRepo.closesOn('AAA', '30m', [startOf('2026-12-14', 1), startOf('2026-12-15', 0), 5])]).toEqual([[startOf('2026-12-14', 1), 12n], [startOf('2026-12-15', 0), 13n]])
    expect((await priceBarRepo.closesOn('AAA', '30m', [])).size).toBe(0)
    expect(await priceBarRepo.newestStart('AAA', '30m')).toBe(startOf('2026-12-15', 0))
    expect(await priceBarRepo.newestStart('BBB', '30m')).toBeNull()
    expect(await priceBarRepo.newestStart('BBB', '1h')).toBe(startOf('2026-12-11', 0))
    expect(await priceBarRepo.status()).toEqual([
      { ticker: 'AAA', source: 'run', count30m: 3, count1h: 1, oldest30m: startOf('2026-12-14', 0), newest30m: startOf('2026-12-15', 0), newestTradeDate30m: '2026-12-15', backfilled30m: true, backfilled30mAt: expect.any(Number), backfilled1h: false, simUsedOn: null, usedOn: null, removalToldOn: null, held: false, hold: null, askedAt: null, restartedOn: null, createdAt: expect.any(Number), lastOutcome: undefined, lastOutcomeAt: null, failStreak: 0, releasedAt: null },
      { ticker: 'BBB', source: 'owner', count30m: 0, count1h: 2, oldest30m: null, newest30m: null, newestTradeDate30m: null, backfilled30m: false, backfilled30mAt: null, backfilled1h: false, simUsedOn: null, usedOn: null, removalToldOn: null, held: false, hold: null, askedAt: null, restartedOn: null, createdAt: expect.any(Number), lastOutcome: undefined, lastOutcomeAt: null, failStreak: 0, releasedAt: null },
    ])
  })

  it('ensure twice keeps a backfill mark and takes the given source', async () => {
    const { priceBarRepo } = setup()
    const { tickers } = priceBarRepo
    expect(await tickers.get('AAA')).toBeNull()
    await tickers.ensure('AAA', 'owner')
    await tickers.markBackfilled('aaa', '1h')
    await tickers.ensure('AAA', 'run')
    expect(await tickers.get('AAA')).toEqual({ backfilled30m: false, backfilled1h: true, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: null })
    expect((await priceBarRepo.status())[0]).toMatchObject({ source: 'run', backfilled1h: true })
  })

  it('get answers when the 30-minute backfill was marked, by the fake\'s clock, and unmark clears one mark only', async () => {
    let now = Date.parse('2026-12-01T10:00:00Z')
    const { priceBarRepo } = makePriceBarFakes(() => now)
    const { tickers } = priceBarRepo
    await tickers.ensure('AAA', 'owner')
    expect(await tickers.get('AAA')).toEqual({ backfilled30m: false, backfilled1h: false, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: null })
    await tickers.markBackfilled('AAA', '30m')
    now += 1000
    await tickers.markBackfilled('AAA', '1h')
    expect(await tickers.get('AAA')).toEqual({ backfilled30m: true, backfilled1h: true, backfilled30mAt: Date.parse('2026-12-01T10:00:00Z'), held: false, heldThrough: null, askedAt: null, restartedOn: null })
    await tickers.unmark('aaa', '30m')
    expect(await tickers.get('AAA')).toEqual({ backfilled30m: false, backfilled1h: true, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: null })
    expect((await priceBarRepo.status())[0]).toMatchObject({ source: 'owner', backfilled30m: false, backfilled1h: true })
    await tickers.unmark('AAA', '1h')
    expect((await tickers.get('AAA'))?.backfilled1h).toBe(false)
    await tickers.unmark('ZZZ', '30m')
    expect(await tickers.get('ZZZ')).toBeNull()
  })

  it('markBackfilled answers true for a ticker that was ensured and false, marking nothing, for one that was not', async () => {
    const { priceBarRepo } = setup()
    expect(await priceBarRepo.tickers.markBackfilled('AAA', '30m')).toBe(false)
    expect(await priceBarRepo.tickers.get('AAA')).toBeNull()
    await priceBarRepo.tickers.ensure('AAA', 'run')
    expect(await priceBarRepo.tickers.markBackfilled('aaa', '30m')).toBe(true)
    expect(await priceBarRepo.tickers.get('AAA')).toEqual({ backfilled30m: true, backfilled1h: false, backfilled30mAt: expect.any(Number), held: false, heldThrough: null, askedAt: null, restartedOn: null })
  })
})

describe('the hold of a ticker (fakes)', () => {
  it('hold makes a row with the source run for a ticker that has none, keeps the marks and source of one that has, and release ends it', async () => {
    let now = 1000
    const { priceBarRepo } = makePriceBarFakes(() => now)
    const { tickers } = priceBarRepo
    await tickers.hold('aaa')
    expect(await tickers.get('AAA')).toEqual({ backfilled30m: false, backfilled1h: false, backfilled30mAt: null, held: true, heldThrough: null, askedAt: null, restartedOn: null })
    expect((await priceBarRepo.status()).map((r) => [r.ticker, r.source, r.held])).toEqual([['AAA', 'run', true]])
    await tickers.ensure('BBB', 'owner')
    await tickers.markBackfilled('BBB', '30m')
    await tickers.hold('BBB')
    expect(await tickers.get('BBB')).toMatchObject({ backfilled30m: true, held: true })
    expect((await priceBarRepo.status())[1]).toMatchObject({ source: 'owner', held: true })
    await tickers.ensure('BBB', 'owner')
    expect((await tickers.get('BBB'))?.held).toBe(true)
    await tickers.release('bbb')
    expect((await tickers.get('BBB'))?.held).toBe(false)
    await tickers.release('ZZZ')
    expect(await tickers.get('ZZZ')).toBeNull()
  })
})

describe('a recorded split adjusts the stored price bars (fakes)', () => {
  const bars = () => [candle('2026-12-14', 0), candle('2026-12-14', 1, { session: 'post' }), candle('2026-12-15', 0), candle('2026-12-16', 0)]

  it('a 2-for-1 split halves the prices before its day, doubles their volume and leaves its own day alone', async () => {
    const { priceBarRepo, priceSplitRepo, rows } = setup()
    await priceBarRepo.store('AAA', '30m', bars(), '2026-12-16', '')
    await priceBarRepo.store('AAA', '1h', [candle('2026-12-14', 0)], '2026-12-16', '')
    await priceBarRepo.store('BBB', '30m', bars(), '2026-12-16', '')
    expect(await priceSplitRepo.record(split(2, 1), [])).toBe('recorded')
    expect(rows.filter((r) => r.ticker === 'AAA').map((r) => [r.close, r.volume])).toEqual([[100_000n, 2_000n], [100_000n, 2_000n], [200_000n, 1_000n], [200_000n, 1_000n], [100_000n, 2_000n]])
    expect(rows.find((r) => r.ticker === 'AAA')).toMatchObject({ open: 100_000n, high: 105_000n, low: 95_000n })
    expect(rows.filter((r) => r.ticker === 'BBB').map((r) => r.close)).toEqual([200_000n, 200_000n, 200_000n, 200_000n])
  })

  it('a 1-for-10 reverse split multiplies the prices by 10 and divides the volume, rounding it down', async () => {
    const { priceBarRepo, priceSplitRepo, rows } = setup()
    await priceBarRepo.store('AAA', '30m', [candle('2026-12-14', 0, { open: 12_345n, close: 12_345n, volume: 15n })], '2026-12-16', '')
    await priceSplitRepo.record(split(1, 10), [])
    expect(rows[0]).toMatchObject({ open: 123_450n, close: 123_450n, volume: 1n })
  })

  it('rounds a price half up to the myriadth', async () => {
    const { priceBarRepo, priceSplitRepo, closes } = setup()
    const at = (i: number, close: bigint) => candle('2026-12-14', i, { open: close, high: close, low: close, close })
    await priceBarRepo.store('AAA', '30m', [at(0, 1n), at(1, 3n), at(2, 2n), at(3, 5n), at(4, 4n)], '2026-12-16', '')
    await priceSplitRepo.record(split(2, 1), [])
    expect(closes()).toEqual([1n, 2n, 1n, 3n, 2n])
  })

  it('the same split again (exists) changes nothing, and an owner split changes no bar', async () => {
    const { priceBarRepo, priceSplitRepo, closes } = setup()
    await priceBarRepo.store('AAA', '30m', bars(), '2026-12-16', '')
    await priceSplitRepo.recordOwner(split(3, 2, '2026-12-14'))
    expect(closes()).toEqual([200_000n, 200_000n, 200_000n, 200_000n])
    await priceSplitRepo.record(split(2, 1), [])
    const after = closes()
    expect(await priceSplitRepo.record(split(2, 1), [])).toBe('exists')
    expect(await priceSplitRepo.record(split(4, 1), [])).toBe('exists')
    expect(closes()).toEqual(after)
  })

  it('a provider split that replaces an owner split adjusts once', async () => {
    const { priceBarRepo, priceSplitRepo, closes } = setup()
    await priceBarRepo.store('AAA', '30m', bars(), '2026-12-16', '')
    await priceSplitRepo.recordOwner(split(3, 2))
    expect(await priceSplitRepo.record(split(2, 1), [])).toBe('replaced-owner')
    expect(closes()).toEqual([100_000n, 100_000n, 200_000n, 200_000n])
  })
})
