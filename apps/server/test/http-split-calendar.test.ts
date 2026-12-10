import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { createApp } from '../src/http/app'
import { SPLIT_CALENDAR_READ_AT } from '../src/domain/split-calendar-read'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { candle } from './price-bar-fixture'
import type { SeedRow } from './split-calendar-fakes'

// today in the HTTP fakes is Tuesday 2026-11-10; the clock is that day at 15:00 UTC
const NOW = new Date('2026-11-10T15:00:00Z')

async function setup(over: { today?: string } = {}) {
  const f = makeFakes()
  f.settings.barTickers = 'TQQQ'
  const app = createApp({ ...makeDeps(f), now: () => NOW, ...(over.today === undefined ? {} : { today: () => over.today! }) })
  const headers = await loginAs(app)
  const get = async () => {
    const res = await app.request('/api/split-calendar', { headers })
    return { res, body: (await res.json()) as { decisions: any[]; entries: any[]; readAt: string | null; stale: boolean; refusal: unknown } }
  }
  const decide = (id: number | string, body: unknown) =>
    app.request(`/api/split-calendar/${id}/decision`, { method: 'POST', headers: { ...json, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  const status = async () => ((await (await app.request('/api/price-bars/status', { headers })).json()) as { tickers: any[] }).tickers
  const restart = (ticker: string) => app.request(`/api/price-bars/${ticker}/restart`, { method: 'POST', headers })
  const entry = (seed: Partial<SeedRow> = {}) => f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-11-05' as ISODate, ...seed }])[0]!
  const collected = async (ticker: string, since: string) => {
    await f.bars.priceBarRepo.tickers.ensure(ticker, 'owner')
    f.bars.tickerRows.get(ticker)!.createdAt = Date.parse(`${since}T17:00:00Z`)
  }
  return { f, app, headers, get, decide, status, restart, entry, collected }
}

// 2026-11-05 is three trading days before today: an entry of that day is not seen when the ticker had prices before it
async function withNotSeen() {
  const t = await setup()
  await t.collected('TQQQ', '2026-11-01')
  return { ...t, e: t.entry() }
}

describe('GET /api/split-calendar', () => {
  test('answers the decisions, the entries with their state, when the calendar was read and whether that is stale', async () => {
    const t = await withNotSeen()
    t.f.settings[SPLIT_CALENDAR_READ_AT] = '2026-11-09T09:15:00.000Z'
    const upcoming = t.entry({ effectiveOn: '2026-11-20' as ISODate, numerator: null, denominator: null, ratioText: 'odd' })
    const { res, body } = await t.get()
    expect(res.status).toBe(200)
    const dto = (row: typeof t.e, over: object = {}) => ({
      id: row.id, ticker: 'TQQQ', effectiveOn: row.effectiveOn, numerator: row.numerator, denominator: row.denominator, ratioText: row.ratioText, missed: 0,
      firstSeenAt: expect.any(String), lastSeenAt: expect.any(String), dismissedAt: null, askAfter: null, acknowledgedAt: null, announcedAt: null, goneToldAt: null, askedAt: null, ...over,
    })
    expect(body).toEqual({
      decisions: [{ kind: 'not-seen', entry: dto(t.e), restartedOn: null }],
      entries: [{ ...dto(t.e), state: 'decision' }, { ...dto(upcoming), numerator: null, denominator: null, ratioText: 'odd', state: 'upcoming' }],
      readAt: '2026-11-09T09:15:00.000Z',
      stale: false,
      refusal: null,
    })
    expect(Date.parse(body.entries[0].firstSeenAt)).toBe(t.e.firstSeenAt)
  })

  test('a not-seen item carries the day its ticker was started again, when that is within five trading days before the entry\'s day', async () => {
    const t = await withNotSeen()
    t.f.bars.tickerRows.get('TQQQ')!.restartedOn = '2026-11-09'
    expect((await t.get()).body.decisions).toMatchObject([{ kind: 'not-seen', restartedOn: '2026-11-09' }])
    t.f.bars.tickerRows.get('TQQQ')!.restartedOn = '2026-10-28' // the bound is Thursday 10-29
    expect((await t.get()).body.decisions).toMatchObject([{ kind: 'not-seen', restartedOn: null }])
  })

  test('stale when the read is more than two days old, and when there was none (readAt null)', async () => {
    const t = await setup()
    expect((await t.get()).body).toMatchObject({ readAt: null, stale: true })
    t.f.settings[SPLIT_CALENDAR_READ_AT] = '2026-11-07T09:15:00.000Z'
    expect((await t.get()).body).toMatchObject({ readAt: '2026-11-07T09:15:00.000Z', stale: true })
    t.f.settings[SPLIT_CALENDAR_READ_AT] = '2026-11-08T15:00:00.000Z'
    expect((await t.get()).body.stale).toBe(false)
    t.f.settings[SPLIT_CALENDAR_READ_AT] = 'not a time'
    expect((await t.get()).body).toMatchObject({ readAt: null, stale: true })
  })

  test('the entries of the tickers the job collects only; a held ticker with nothing explaining it is a prices-changed decision', async () => {
    const t = await setup()
    t.entry({ ticker: 'SOXL' })
    expect((await t.get()).body.entries).toEqual([])
    await t.f.bars.priceBarRepo.tickers.hold('TQQQ', { compared: 30, differed: 30, factorPpm: 900_000, through: '2026-11-04' as ISODate })
    const { body } = await t.get()
    expect(body.decisions).toEqual([{ kind: 'prices-changed', ticker: 'TQQQ', since: expect.any(String), compared: 30, differed: 30, factorPpm: 900_000, context: null, askedAt: null }])
  })

  test('every instant is an ISO string, the day a prices-changed item was told included', async () => {
    const t = await setup()
    await t.f.bars.priceBarRepo.tickers.hold('TQQQ', { compared: 30, differed: 30, factorPpm: 900_000, through: '2026-11-04' as ISODate })
    await t.f.bars.priceBarRepo.tickers.markAsked('TQQQ')
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
    const item = (await t.get()).body.decisions[0]
    expect(item.askedAt).toMatch(iso)
    expect(item.since).toMatch(iso)
    expect(item.told).toBeUndefined()
  })

  test('behind the sign-in', async () => {
    const t = await setup()
    expect((await t.app.request('/api/split-calendar')).status).toBe(401)
    expect((await t.app.request('/api/split-calendar/1/decision', { method: 'POST', headers: json, body: '{"action":"dismiss"}' })).status).toBe(401)
  })
})

describe('POST /api/split-calendar/:id/decision', () => {
  test('dismiss: any entry that is not recorded; it leaves the decisions and shows as dismissed, and restore brings it back', async () => {
    const t = await withNotSeen()
    const res = await t.decide(t.e.id, { action: 'dismiss' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(t.e.dismissedAt).not.toBeNull()
    const after = (await t.get()).body
    expect(after.decisions).toEqual([])
    expect(after.entries.map((e: any) => e.state)).toEqual(['dismissed'])
    expect((await t.decide(t.e.id, { action: 'restore' })).status).toBe(200)
    expect(t.e.dismissedAt).toBeNull()
    expect((await t.get()).body.decisions).toHaveLength(1)
  })

  test('dismiss: a waiting or upcoming entry (not only one with an item) and a gone one; a recorded entry is 409 not-open, and so is one already dismissed', async () => {
    const t = await setup()
    const upcoming = t.entry({ effectiveOn: '2026-11-20' as ISODate })
    const gone = t.entry({ effectiveOn: '2026-10-20' as ISODate, missed: 2 })
    const recorded = t.entry({ effectiveOn: '2026-11-04' as ISODate })
    t.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-11-04' as ISODate, numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x' })
    expect((await t.decide(upcoming.id, { action: 'dismiss' })).status).toBe(200)
    expect((await t.decide(gone.id, { action: 'dismiss' })).status).toBe(200)
    const refused = await t.decide(recorded.id, { action: 'dismiss' })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'not-open' })
    expect(recorded.dismissedAt).toBeNull()
    expect((await t.decide(upcoming.id, { action: 'dismiss' })).status).toBe(409)
  })

  test('an entry recorded by an owner\'s row only can still be dismissed', async () => {
    const t = await setup()
    const e = t.entry()
    t.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-11-05' as ISODate, numerator: 2, denominator: 1, source: 'owner', recordedAt: 'x' })
    expect((await t.decide(e.id, { action: 'dismiss' })).status).toBe(200)
  })

  test('restore: only a dismissed entry', async () => {
    const t = await setup()
    const e = t.entry()
    const res = await t.decide(e.id, { action: 'restore' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'not-open' })
  })

  test('watch: an open not-seen item is asked again after five trading days; the item closes until then', async () => {
    const t = await withNotSeen()
    const res = await t.decide(t.e.id, { action: 'watch' })
    expect(res.status).toBe(200)
    expect(t.e.askAfter).toBe('2026-11-17') // 11-11, 11-12, 11-13, 11-16, 11-17
    const after = (await t.get()).body
    expect(after.decisions).toEqual([])
    expect(after.entries.map((e: any) => [e.state, e.askAfter])).toEqual([['waiting', '2026-11-17']])
    expect((await t.decide(t.e.id, { action: 'watch' })).status).toBe(409)
  })

  test('watch clears the told mark as it sets ask_after, so that the reopened item is told again', async () => {
    const t = await withNotSeen()
    t.e.askedAt = Date.now()
    expect((await t.decide(t.e.id, { action: 'watch' })).status).toBe(200)
    expect(t.e.askAfter).toBe('2026-11-17')
    expect(t.e.askedAt).toBeNull()
  })

  test('watch: 409 for an entry with no open not-seen item (upcoming, dismissed, ratios differ)', async () => {
    const t = await setup()
    await t.collected('TQQQ', '2026-11-01')
    const upcoming = t.entry({ effectiveOn: '2026-11-20' as ISODate })
    expect((await t.decide(upcoming.id, { action: 'watch' })).status).toBe(409)
    expect(upcoming.askAfter).toBeNull()
    const dismissed = t.entry({ effectiveOn: '2026-11-04' as ISODate, dismissedAt: 1 })
    expect((await t.decide(dismissed.id, { action: 'watch' })).status).toBe(409)
    const differs = t.entry({ effectiveOn: '2026-10-28' as ISODate })
    t.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-10-28' as ISODate, numerator: 3, denominator: 1, source: 'provider', recordedAt: 'x' })
    expect((await t.decide(differs.id, { action: 'watch' })).status).toBe(409)
  })

  test('ack: an open ratios-differ item closes; it shows as recorded afterwards', async () => {
    const t = await setup()
    const e = t.entry()
    t.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-11-05' as ISODate, numerator: 3, denominator: 1, source: 'provider', recordedAt: 'x' })
    expect((await t.get()).body.decisions).toMatchObject([{ kind: 'ratios-differ', recorded: { effectiveOn: '2026-11-05', numerator: 3, denominator: 1 } }])
    const res = await t.decide(e.id, { action: 'ack' })
    expect(res.status).toBe(200)
    expect(e.acknowledgedAt).not.toBeNull()
    const after = (await t.get()).body
    expect(after.decisions).toEqual([])
    expect(after.entries.map((x: any) => x.state)).toEqual(['recorded'])
    expect((await t.decide(e.id, { action: 'ack' })).status).toBe(409)
  })

  test('ack: 409 for an entry whose item is not ratios-differ', async () => {
    const t = await withNotSeen()
    expect((await t.decide(t.e.id, { action: 'ack' })).status).toBe(409)
    expect(t.e.acknowledgedAt).toBeNull()
  })

  test('404 not-found for an unknown or unreadable id, 400 invalid-body for another action or a body that is not an action', async () => {
    const t = await withNotSeen()
    for (const id of [999, 'x', '0', '1.5']) {
      const res = await t.decide(id, { action: 'dismiss' })
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not-found' })
    }
    for (const body of [{ action: 'delete' }, { action: 1 }, {}, [], 'not json', 'null']) {
      const res = await t.decide(t.e.id, body)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-body' })
    }
    expect(t.e.dismissedAt).toBeNull()
    expect(t.e.askAfter).toBeNull()
  })
})

// a hold that kept 2026-11-05 at half the price, whose entry of 2026-11-06 explains it through 2026-11-13
async function withExplainedHold(today?: string) {
  const t = await setup(today === undefined ? {} : { today })
  await t.f.bars.priceBarRepo.tickers.ensure('TQQQ', 'run')
  t.f.bars.rows.push({ ...candle('2026-11-05', 0), ticker: 'TQQQ', barSize: '30m' })
  await t.f.bars.priceBarRepo.tickers.hold('TQQQ', { compared: 30, differed: 30, factorPpm: 500_000, through: '2026-11-05' as ISODate })
  t.entry({ effectiveOn: '2026-11-06' as ISODate })
  return t
}

describe('an explained hold', () => {
  test('the status row says what explains it, and null for a ticker that is not held', async () => {
    const t = await withExplainedHold()
    await t.f.bars.priceBarRepo.tickers.ensure('SOXL', 'owner')
    t.f.settings.barTickers = 'TQQQ,SOXL'
    expect((await t.status()).map((r) => [r.ticker, r.state, r.explanation])).toEqual([['SOXL', 'backfilling', null], ['TQQQ', 'terms-changed', 'calendar']])
  })

  test('the status row says lagging for a recorded split the provider\'s candles have not followed', async () => {
    const t = await setup()
    await t.f.bars.priceBarRepo.tickers.hold('TQQQ', { compared: 30, differed: 30, factorPpm: 2_000_000, through: '2026-11-05' as ISODate })
    t.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-11-06' as ISODate, numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x' })
    expect((await t.status())[0].explanation).toBe('lagging')
  })

  test('"Start again" is refused with 409 explained, and nothing is deleted', async () => {
    const t = await withExplainedHold()
    const res = await t.restart('tqqq')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'explained' })
    expect(t.f.bars.rows).toHaveLength(1)
    expect((await t.f.bars.priceBarRepo.status())[0]).toMatchObject({ held: true, count30m: 1 })
  })

  test('once the explanation ran out the status row says null, the hold is a decision and "Start again" works', async () => {
    const t = await withExplainedHold('2026-11-16') // the sixth trading day after 11-06
    expect((await t.status())[0]).toMatchObject({ state: 'terms-changed', explanation: null })
    expect((await t.get()).body.decisions).toMatchObject([{ kind: 'prices-changed', ticker: 'TQQQ', context: { kind: 'calendar', effectiveOn: '2026-11-06' } }])
    const res = await t.restart('TQQQ')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(t.f.bars.rows).toHaveLength(0)
  })

  test('a ticker with no row is still 404 and one that is not held 409 not-held', async () => {
    const t = await setup()
    await t.f.bars.priceBarRepo.tickers.ensure('QID', 'owner')
    expect((await t.restart('QID')).status).toBe(409)
    const none = await t.restart('NOPE')
    expect(none.status).toBe(404)
    expect(await none.json()).toEqual({ error: 'not-found' })
  })
})
