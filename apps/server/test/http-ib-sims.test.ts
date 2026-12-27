import { describe, expect, spyOn, test } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { addDays } from '@st/calendar'
import { MarketDataError } from '@st/market-data'
import { simFigures } from '../src/sim/ib-sim-figures'
import { simulateIb } from '../src/sim/ib-sim'
import { simHttp } from './ib-sim-http-fixture'

describe('POST /api/ib/sims', () => {
  test('a ready ticker: 200 with an id; the sim is stored with the figures simFigures gives; sim_used_on is today and a telling is cleared', async () => {
    const s = await simHttp()
    s.f.bars.tickerRows.get('SIMQ')!.removalToldOn = '2027-06-01'
    const res = await s.req('POST', '/api/ib/sims', s.form({ ticker: 'simq' }))
    expect(res).toEqual({ status: 200, body: { id: 1 } })

    const input = { ticker: 'SIMQ', from: '2027-01-04', to: '2027-03-31', settings: s.story.settings, costPpm: s.story.costPpm }
    const result = simulateIb(input, { daily: s.story.daily, candles: s.story.candles.filter((c) => c.tradeDate >= input.from && c.tradeDate <= input.to) })
    const expected = simFigures(result, s.story.settings.poolCents)
    expect(s.f.ibSim.sims).toHaveLength(1)
    expect(s.f.ibSim.sims[0]).toMatchObject({ ticker: 'SIMQ', from: '2027-01-04', to: '2027-03-31', firstDay: result.firstDay, lastDay: result.lastDay, costPpm: 700, engineVersion: IB_ENGINE_VERSION, stopReason: null, stoppedOn: null })
    expect(s.f.ibSim.sims[0]!.figures).toEqual(expected.figures)
    expect(s.f.ibSim.sims[0]!.settings).toEqual(s.story.settings)
    expect(s.f.ibSim.cycleRows.map(({ simId: _id, ...c }) => c)).toEqual(expected.cycles)
    expect(s.f.ibSim.dayRows).toHaveLength(result.days.length)
    expect(s.f.bars.tickerRows.get('SIMQ')).toMatchObject({ source: 'owner', simUsedOn: s.today, removalToldOn: null })
  })

  test('a useForSim that throws after the insert: 200 with the id, the sim is listed, one log line', async () => {
    const s = await simHttp()
    s.f.bars.priceBarRepo.tickers.useForSim = async () => { throw new Error('db gone') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await s.req('POST', '/api/ib/sims', s.form())
      expect(res).toEqual({ status: 200, body: { id: 1 } })
      expect(errors.mock.calls).toEqual([['[ib-sim] could not mark SIMQ used for the sim 1: db gone']])
    } finally {
      errors.mockRestore()
    }
    const list = await s.req('GET', '/api/ib/sims')
    expect(list.status).toBe(200)
    expect(list.body.map((r: { id: number }) => r.id)).toEqual([1])
  })

  test('the daily bars are read from 20 days before from through to', async () => {
    const s = await simHttp()
    await s.req('POST', '/api/ib/sims', s.form())
    expect(s.calls).toEqual([{ ticker: 'SIMQ', from: addDays('2027-01-04', -20), to: '2027-03-31' }])
  })

  test('a held ticker: 409 ticker-held, even when it is not ready; nothing stored, sim_used_on not written, no daily read', async () => {
    const s = await simHttp()
    const row = s.f.bars.tickerRows.get('SIMQ')!
    row.heldAt = Date.now()
    row.backfilled1hAt = null
    const res = await s.req('POST', '/api/ib/sims', s.form())
    expect(res).toEqual({ status: 409, body: { error: 'ticker-held' } })
    expect(s.f.ibSim.sims).toEqual([])
    expect(row.simUsedOn).toBeNull()
    expect(s.calls).toEqual([])
  })

  test('a ticker whose 1-hour backfill is not marked: 409 bars-not-ready; nothing stored, nothing written', async () => {
    const s = await simHttp()
    const row = s.f.bars.tickerRows.get('SIMQ')!
    row.backfilled1hAt = null
    const res = await s.req('POST', '/api/ib/sims', s.form())
    expect(res).toEqual({ status: 409, body: { error: 'bars-not-ready' } })
    expect(s.f.ibSim.sims).toEqual([])
    expect(row.simUsedOn).toBeNull()
    expect(s.calls).toEqual([])
  })

  test('a ticker with no row: 409 bars-not-ready and still no row', async () => {
    const s = await simHttp()
    const res = await s.req('POST', '/api/ib/sims', s.form({ ticker: 'NOROW' }))
    expect(res).toEqual({ status: 409, body: { error: 'bars-not-ready' } })
    expect(s.f.bars.tickerRows.has('NOROW')).toBe(false)
    expect(s.f.ibSim.sims).toEqual([])
  })

  test('a provider failure: 502 market-data:http; nothing stored', async () => {
    const s = await simHttp()
    s.provider.failWith = new MarketDataError('http')
    const res = await s.req('POST', '/api/ib/sims', s.form())
    expect(res).toEqual({ status: 502, body: { error: 'market-data:http' } })
    expect(s.f.ibSim.sims).toEqual([])
    expect(s.f.bars.tickerRows.get('SIMQ')!.simUsedOn).toBeNull()
  })

  test('a range with daily bars only in the lead: 422 not-enough-bars', async () => {
    const s = await simHttp()
    s.daily.splice(0, s.daily.length, ...s.story.daily.filter((b) => b.date < '2027-01-04'))
    const res = await s.req('POST', '/api/ib/sims', s.form())
    expect(res).toEqual({ status: 422, body: { error: 'not-enough-bars' } })
    expect(s.f.ibSim.sims).toEqual([])
    expect(s.f.bars.tickerRows.get('SIMQ')!.simUsedOn).toBeNull()
  })

  test('the body is refused with its field', async () => {
    const s = await simHttp()
    const cases: [Record<string, unknown>, string][] = [
      [{ ticker: 'BRK/B' }, 'invalid ticker'],
      [{ ticker: 'A,B' }, 'invalid ticker'],
      [{ from: addDays(s.today, -731) }, 'invalid from'],
      [{ from: '2027-02-30' }, 'invalid from'],
      [{ to: s.today }, 'invalid to'],
      [{ to: 'x' }, 'invalid to'],
      [{ from: '2027-03-10', to: '2027-03-05' }, 'invalid range'],
      [{ from: '2027-03-06', to: '2027-03-07' }, 'invalid range'],
      [{ splits: 25 }, 'invalid splits'],
      [{ poolCents: undefined }, 'invalid poolCents'],
      [{ costPpm: 7 }, 'invalid costPpm'],
      [{ reverseAboveTenths: 300 }, 'invalid reverseAboveTenths'],
      [{ reverseOnPrice: 'yes' }, 'invalid reverseOnPrice'],
    ]
    for (const [over, error] of cases) {
      const res = await s.req('POST', '/api/ib/sims', s.form(over))
      expect({ over, res }).toEqual({ over, res: { status: 400, body: { error } } })
    }
    expect((await s.req('POST', '/api/ib/sims')).body).toEqual({ error: 'invalid ticker' })
    expect(s.f.ibSim.sims).toEqual([])
    expect(s.calls).toEqual([])
  })

  test('the costPpm of the settings default applies when the body has none', async () => {
    const s = await simHttp()
    const { costPpm: _c, ...body } = s.form()
    expect((await s.req('POST', '/api/ib/sims', body)).status).toBe(200)
    expect(s.f.ibSim.sims[0]!.costPpm).toBe(700)
  })

  test('reverseAboveTenths and reverseOnPrice are stored and answered as sent, false included; without them the settings have no key', async () => {
    const s = await simHttp()
    expect((await s.req('POST', '/api/ib/sims', s.form({ reverseAboveTenths: 174, reverseOnPrice: true }))).body).toEqual({ id: 1 })
    expect((await s.req('POST', '/api/ib/sims', s.form())).body).toEqual({ id: 2 })
    expect((await s.req('POST', '/api/ib/sims', s.form({ reverseOnPrice: false }))).body).toEqual({ id: 3 })

    const settings = async (id: number) => [s.f.ibSim.sims[id - 1]!.settings, (await s.req('GET', `/api/ib/sims/${id}`)).body.settings]
    for (const got of await settings(1)) expect(got).toMatchObject({ reverseAboveTenths: 174, reverseOnPrice: true })
    for (const got of await settings(2)) {
      expect('reverseAboveTenths' in got).toBe(false)
      expect('reverseOnPrice' in got).toBe(false)
    }
    for (const got of await settings(3)) expect(got.reverseOnPrice).toBe(false)
  })

  test('no session: 401', async () => {
    const s = await simHttp()
    expect((await s.req('POST', '/api/ib/sims', s.form(), false)).status).toBe(401)
    expect((await s.req('GET', '/api/ib/sims', undefined, false)).status).toBe(401)
    expect((await s.req('POST', '/api/ib/sims/daily-prices', {}, false)).status).toBe(401)
  })
})

describe('POST /api/ib/sims/daily-prices', () => {
  test('200 with the count of bars read; nothing else written', async () => {
    const s = await simHttp()
    const res = await s.req('POST', '/api/ib/sims/daily-prices', { ticker: 'simq', from: '2027-01-04', to: '2027-03-31' })
    const lo = addDays('2027-01-04', -20)
    expect(res).toEqual({ status: 200, body: { ok: true, count: s.story.daily.filter((b) => b.date >= lo && b.date <= '2027-03-31').length } })
    expect(s.calls).toEqual([{ ticker: 'SIMQ', from: lo, to: '2027-03-31' }])
    expect(s.f.ibSim.sims).toEqual([])
    expect(s.f.bars.tickerRows.get('SIMQ')!.simUsedOn).toBeNull()
  })

  test('the same field refusals', async () => {
    const s = await simHttp()
    const ok = { ticker: 'SIMQ', from: '2027-01-04', to: '2027-03-31' }
    const cases: [Record<string, unknown>, string][] = [
      [{ ticker: 'BRK/B' }, 'invalid ticker'],
      [{ from: addDays(s.today, -731) }, 'invalid from'],
      [{ to: s.today }, 'invalid to'],
      [{ from: '2027-03-10', to: '2027-03-05' }, 'invalid range'],
      [{ from: '2027-03-06', to: '2027-03-07' }, 'invalid range'],
    ]
    for (const [over, error] of cases) {
      expect((await s.req('POST', '/api/ib/sims/daily-prices', { ...ok, ...over })).body).toEqual({ error })
    }
    expect(s.calls).toEqual([])
  })

  test('a provider failure: 502', async () => {
    const s = await simHttp()
    s.provider.failWith = new MarketDataError('no-data')
    const res = await s.req('POST', '/api/ib/sims/daily-prices', { ticker: 'SIMQ', from: '2027-01-04', to: '2027-03-31' })
    expect(res).toEqual({ status: 502, body: { error: 'market-data:no-data' } })
  })
})
