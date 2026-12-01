/**
 * The candle holds step of the intraday candles e2e (e2e-price-bars-end.ts calls it last), on the tickers of the earlier steps: one past
 * candle that the provider revises to 60% of its close (CNDA: stored as usual, no hold, the stored candle stays); a held ticker that
 * is started again (CNDE: held by a provider's changed prices, `POST /api/price-bars/CNDE/restart`, its candles fetched again from
 * the next run on); and CNDC, held since step 5, whose stored candles no 30-minute answer overlaps once the clock is far enough
 * (its `5d` and `60d` answers are judged by the provider's daily prices: kept while they disagree, released once the provider reports
 * the split and the stored candles are adjusted for it, a `60d` answer then stored in one set of terms).
 */
import { nextTradingDay, type ISODate } from '../packages/calendar/src/index'
import { iso, P, priceCents, slotAt, T, T1, T2, TICKER, tradingDay, type StatusRow, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const T3: ISODate = nextTradingDay(T2)
/** A day so far on that the 60 session windows of a `60d` answer (the 14th to the 73rd of the provider's days) hold none of CNDC's stored days (the 1st to the 11th). */
const FAR: ISODate = tradingDay(72)
const FAR1: ISODate = nextTradingDay(FAR)

export async function checkPriceBarsHolds(s: Story): Promise<void> {
  const { c, k, repos } = s
  const row = async (ticker: string): Promise<StatusRow> => (await s.status()).find((r) => r.ticker === ticker)!
  const restart = (ticker: string) => c.req('POST', `/price-bars/${ticker}/restart`, undefined, c.token)

  // ---- 11. one past candle of the answer is revised to 60% of its close: a correction, not a change of terms
  const revisedAt = slotAt(P, '14:00')
  const stored11 = (await repos.priceBarRepo.closesOn(TICKER, '30m', [revisedAt])).get(revisedAt)!
  k.provider.bump.set(`${TICKER}@${revisedAt}`, -Math.round((Number(stored11) / 100) * 0.4))
  s.at(T2, '09:03:20')
  const sends11 = k.sends.length
  const warnings: string[] = []
  const warn = console.warn
  console.warn = (...a: unknown[]) => { warnings.push(a.join(' ')) }
  let r11
  try {
    r11 = await s.run()
  } finally {
    console.warn = warn
  }
  c.ok(r11.outcomes[TICKER] === 'stored' && r11.held === 1 && r11.outcomes.CNDC === 'terms-changed', `run at 09:03: ${TICKER} stored although a past candle came back at 60%, only CNDC is held: ${JSON.stringify(r11)}`)
  const after11 = await repos.priceBarRepo.closesOn(TICKER, '30m', [revisedAt, slotAt(T2, '08:30')])
  c.ok(after11.get(revisedAt) === stored11, `the revised candle (${iso(revisedAt)}) is not overwritten: stays ${stored11}`)
  c.ok(after11.has(slotAt(T2, '08:30')) && (await row(TICKER)).state === 'ok', `${TICKER}'s answer is stored as usual (the 08:30 candle of today is there) and its state is ok`)
  const line = warnings.find((w) => w.includes('revised candles, stored as they are'))
  c.ok(line !== undefined && line.includes(`${TICKER} 30m 5d`) && / differed 1 /.test(line) && line.includes(`first ${iso(revisedAt)}`) && line.includes(` stored ${stored11} `),
    `one log line names the revised candle: ${line}`)
  c.ok(!warnings.some((w) => w.includes('terms changed') && w.includes(TICKER)) && k.sends.length === sends11, 'no hold was logged for it and no message went out')

  // ---- 12. a held ticker is started again (CNDE): the provider's candles of the days before T3 come back at three times the stored price
  k.provider.scale.set('CNDE', { before: T3, factor: 3 })
  s.at(T3, '04:33:20')
  const r12 = await s.run()
  c.ok(r12.outcomes.CNDE === 'terms-changed' && r12.outcomes.CNDC === 'terms-changed' && r12.held === 2 && r12.stored === 3, `run at 04:33 on ${T3}: CNDE is terms-changed next to CNDC: ${JSON.stringify(r12)}`)
  const held12 = await row('CNDE')
  c.ok(held12.state === 'terms-changed' && held12.why === null && held12.hold !== null && held12.hold.factorPpm === 3_000_000 && held12.hold.differed === held12.hold.compared && held12.hold.compared! >= 90 && !Number.isNaN(Date.parse(held12.hold.since)),
    `status route: CNDE is held with its figures (every compared candle came back at x3.00): ${JSON.stringify(held12)}`)
  c.ok(k.sends.at(-1) === k.notice('terms-changed', 'CNDC, CNDE'), `the first message of the day names both: ${JSON.stringify(k.sends.at(-1))}`)
  const cndc12 = (await k.rows('CNDC')).length
  const noRow = await restart('ZZZY')
  c.ok(noRow.status === 404 && (await jsonOf(noRow)).error === 'not-found', 'POST /api/price-bars/ZZZY/restart (no row) -> 404 not-found')
  const done = await restart('cnde')
  c.ok(done.status === 200 && (await jsonOf(done)).ok === true, 'POST /api/price-bars/cnde/restart -> 200 { ok: true }')
  const gone = await row('CNDE')
  c.ok((await k.rows('CNDE')).length === 0 && gone.count30m === 0 && gone.count1h === 0 && gone.hold === null && gone.state === 'no-candles' && gone.why === 'catching-up',
    `no candle of CNDE is left, the row is not held (the newest run's terms-changed makes it no-candles, catching up): ${JSON.stringify(gone)}`)
  const marks12 = await repos.priceBarRepo.tickers.get('CNDE')
  c.ok(marks12?.held === false && marks12.backfilled30m === false && marks12.backfilled1h === false && (await k.rows('CNDC')).length === cndc12, "both its backfill marks are cleared, and CNDC's candles are untouched")
  const again = await restart('CNDE')
  c.ok(again.status === 409 && (await jsonOf(again)).error === 'not-held', 'a second POST -> 409 not-held')
  s.at(T3, '05:03:20')
  const from12 = k.provider.requests.length
  const r12b = await s.run()
  c.ok(r12b.outcomes.CNDE === 'stored' && r12b.backfilled === 0 && k.since(from12).filter((q) => q.startsWith('CNDE')).join() === 'CNDE 30m 5d', `run at 05:03: CNDE stores its 5d candles and takes no backfill before 08:00: ${k.since(from12)}`)
  const row12b = await row('CNDE')
  c.ok(row12b.state === 'backfilling' && row12b.count30m > 100 && row12b.count1h === 0 && row12b.hold === null, `status route: CNDE is backfilling, no 1-hour candle yet: ${JSON.stringify(row12b)}`)
  s.at(T3, '08:03:20')
  const from12c = k.provider.requests.length
  const r12c = await s.run()
  c.ok(r12c.outcomes.CNDE === 'stored' && r12c.backfilled === 1 && same(k.since(from12c).filter((q) => q.startsWith('CNDE')), ['CNDE 30m 60d', 'CNDE 1h 730d']), `run at 08:03: CNDE backfills 60d and 730d of 1 hour: ${k.since(from12c)}`)
  const row12c = await row('CNDE')
  c.ok(row12c.state === 'ok' && row12c.oldest30m === iso(slotAt('2027-01-19', '04:00')) && row12c.count1h > 100, `status route: CNDE is ok, back to 2027-01-19: ${JSON.stringify(row12c)}`)
  const rows12 = await k.rows('CNDE')
  const strays12 = rows12.filter((r) => r.close !== priceCents('CNDE', r.tradeDate, r.startAt, 0) * (r.tradeDate < T3 ? 300 : 100))
  c.ok(strays12.length === 0 && rows12.some((r) => r.size === '30m') && rows12.some((r) => r.size === '1h'),
    `its new candles of both sizes (${rows12.length}) are in the provider's present terms: three times for the days before 2027-02-05, once from it: ${strays12.slice(0, 3).map((r) => `${r.size}@${r.startAt}`)}`)

  // ---- 13. CNDC, held since step 5, with no 30-minute answer that overlaps its stored candles: the daily prices decide
  const hold13 = (await row('CNDC')).hold
  c.ok(hold13 !== null && hold13.compared === 315 && hold13.differed === 300 && hold13.factorPpm === 2_000_000 && !Number.isNaN(Date.parse(hold13.since)), `CNDC's hold keeps what its last answer showed (300 of 315 stored candles, the ten days before 2027-02-02, came back at x2.00): ${JSON.stringify(hold13)}`)
  // the other tickers are left out of what follows: the run of CNDA is closed, the owner's list is CNDC alone
  const run = (await repos.runRepo.list()).find((r) => r.ticker === TICKER)!
  c.ok((await c.req('PATCH', `/runs/${run.id}`, { status: 'closed' }, c.token)).status === 200 && (await s.setTickers('cndc')) === 200, `the run of ${TICKER} is closed and the owner's list is cndc alone: CNDC is the only ticker collected`)
  const rows13 = await k.rows('CNDC')
  const newest13 = rows13.at(-1)!.tradeDate
  c.ok(newest13 === T && tradingDay(72 - 59) > newest13, `CNDC's newest stored day is ${newest13}; the 60 days of a 60d answer on ${FAR} start at ${tradingDay(72 - 59)}, so no answer overlaps what is stored`)
  const sentTerms13 = () => k.sends.filter((m) => m === k.notice('terms-changed', 'CNDC')).length
  const sends13 = sentTerms13()
  // the provider answers every price of every day at twice the stored terms and has reported no split
  k.provider.scale.set('CNDC', { before: '2099-01-01', factor: 2 })
  for (const [hms, range] of [['05:33:20', '5d'], ['08:03:20', '60d']] as const) {
    s.at(FAR, hms)
    const from = k.provider.requests.length
    const r = await s.run()
    c.ok(r.tickers === 1 && r.outcomes.CNDC === 'terms-changed' && r.held === 1, `run at ${hms} on ${FAR}: CNDC stays held, its ${range} answer judged by the daily prices: ${JSON.stringify(r)}`)
    c.ok(same(k.since(from), ['CNDC 1d', `CNDC 30m ${range}`]), `one daily request, then the ${range} candles: ${k.since(from)}`)
    c.ok(same(await k.rows('CNDC'), rows13), 'nothing of its answer is stored')
  }
  const held13 = await row('CNDC')
  c.ok(held13.state === 'terms-changed' && same(held13.hold, hold13) && sentTerms13() === sends13 + 1, `status route: still held with the same hold; one message on ${FAR}: ${JSON.stringify(held13)}`)

  // the provider reports the split (a 1-for-2 reverse split dated T1): the next run records it, adjusts what is stored and releases the hold
  k.provider.announced.set('CNDC', [{ date: T1, numerator: 1, denominator: 2 }])
  s.at(FAR1, '04:33:20')
  const from13 = k.provider.requests.length
  const r13 = await s.run()
  c.ok(r13.outcomes.CNDC === 'gap' && r13.held === 1, `run at 04:33 on ${FAR1}: the hold is released and its 5d answer is a gap: ${JSON.stringify(r13)}`)
  c.ok(same(k.since(from13), ['CNDC 1d', 'CNDC 30m 5d']), `one daily request: ${k.since(from13)}`)
  const splits13 = await repos.priceSplitRepo.listForTicker('CNDC')
  c.ok(splits13.length === 1 && splits13[0]!.effectiveOn === T1 && splits13[0]!.numerator === 1 && splits13[0]!.denominator === 2 && splits13[0]!.source === 'provider', `the split is recorded as the provider's: 1-for-2 from ${T1}`)
  const released13 = await row('CNDC')
  c.ok(released13.hold === null && released13.state === 'behind' && released13.why === 'catching-up' && (await repos.priceBarRepo.tickers.get('CNDC'))?.held === false, `status route: not held, behind and catching up: ${JSON.stringify(released13)}`)
  const was13 = new Map(rows13.map((r) => [`${r.size}@${r.startAt}`, r]))
  const adjusted = await k.rows('CNDC')
  c.ok(adjusted.length === rows13.length && adjusted.every((r) => {
    const w = was13.get(`${r.size}@${r.startAt}`)
    return w !== undefined && r.close === w.close * 2 && r.volume === Math.floor(w.volume / 2)
  }), `every stored candle of both sizes (${adjusted.length}) is adjusted once: price x2, volume halved`)
  c.ok(k.sends.at(-1) === k.notice('behind', 'CNDC'), `the only message that day is the behind line: ${JSON.stringify(k.sends.at(-1))}`)

  s.at(FAR1, '08:03:20')
  const from13b = k.provider.requests.length
  const r13b = await s.run()
  c.ok(r13b.outcomes.CNDC === 'stored' && r13b.held === 0 && same(k.since(from13b), ['CNDC 1d', 'CNDC 30m 60d']), `run at 08:03: its 60d answer is stored: ${JSON.stringify(r13b)} ${k.since(from13b)}`)
  const all13 = await k.rows('CNDC')
  const strays = all13.filter((r) => r.close !== priceCents('CNDC', r.tradeDate, r.startAt, 0) * 200)
  c.ok(all13.length > adjusted.length && strays.length === 0, `every stored candle of CNDC (${all13.length}, both sizes) is in one set of terms, the provider's: ${strays.slice(0, 3).map((r) => `${r.size}@${r.startAt}`)}`)
  const row13 = await row('CNDC')
  c.ok(row13.state === 'ok' && row13.hold === null && row13.why === null && row13.oldest30m === iso(slotAt('2027-01-19', '04:00')) && row13.newest30m !== null, `status route: CNDC is ok, and its history from 2027-01-19 is kept: ${JSON.stringify(row13)}`)
  c.ok(k.provider.violations.length === 0, 'every request of the holds step asked for events=splits, and every candles request for includePrePost=true')
}
