/**
 * The later steps of the intraday candles e2e (e2e-price-bars.ts runs the first three): a provider's 2-for-1 split reported in an answer
 * (CNDB), candles that come back in other terms with no split (CNDC: `terms-changed`, one message a day), a ticker whose newest candle
 * is old and whose backfill mark is old (CNDD: a `5d` that is a gap before 08:00, `60d` after), a day the market is closed, and the status route's
 * states; e2e-price-bars-end.ts adds a symbol the provider does not know and a ticker taken off the list.
 */
import type { IntradayBar } from '../packages/market-data/src/intraday'
import { renderSplitRecorded } from '../packages/telegram/src/splits'
import { runPriceBars } from '../apps/server/src/pipeline/price-bars'
import { checkPriceBarsEnd } from './e2e-price-bars-end'
import { dailyClose, HOLIDAY, iso, P, slotAt, T, T1, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export async function checkPriceBarsMore(s: Story): Promise<void> {
  const { c, k, repos, pool } = s

  // ---- 4. a provider's 2-for-1 split, dated yesterday, reported in an answer
  k.provider.splits.set('CNDB', [{ date: P, numerator: 2, denominator: 1 }])
  const before4 = await k.rows('CNDB')
  s.at(T, '11:33:20')
  const asked4 = k.provider.requests.length
  const r4 = await s.run()
  c.ok(r4.outcomes.CNDB === 'stored' && r4.stored === 4 && r4.held === 0 && r4.failed === 0 && r4.backfilled === 1, `run at 11:33: CNDB stored with its split recorded first: ${JSON.stringify(r4)}`)
  c.ok(same(k.since(asked4), ['CNDA 30m 5d', 'CNDB 30m 5d', 'CNDB 1d', 'CNDC 30m 5d', 'CNDE 30m 60d', 'CNDE 1h 730d']), `the split recorder's refresh asks CNDB's daily bars, and the third new ticker (CNDE) is backfilled by the next run, which it had waited for: ${k.since(asked4)}`)
  const cnde = await repos.priceBarRepo.tickers.get('CNDE')
  c.ok(cnde?.backfilled30m === true && cnde.backfilled1h === true && (await k.rows('CNDE', '30m')).length === 315 && (await k.rows('CNDE', '1h')).length === 168, 'CNDE: marked, 315 candles of 30 minutes and 168 of 1 hour (the 1-hour candle of 10:30 is over at 11:33)')
  const recorded = await repos.priceSplitRepo.listForTicker('CNDB')
  c.ok(recorded.length === 1 && recorded[0]!.effectiveOn === P && recorded[0]!.numerator === 2 && recorded[0]!.denominator === 1 && recorded[0]!.source === 'provider',
    `the split is recorded as the provider's: 2-for-1 from ${P}`)
  // the split calendar was read before this step (by the Infinite Buying story of e2e-split-calendar-ib.ts, whose clock is ahead of the real one, so that the read counts as fresh) and lists no split near this day
  const notice = renderSplitRecorded({ ticker: 'CNDB', effectiveOn: P, numerator: 2, denominator: 1, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], other: [], nearOwnerSplit: null, notOnCalendar: true }, 'en')
  c.ok(k.sends.length === 1 && k.sends[0] === notice, `the split recorder's message is the only message sent: ${JSON.stringify(k.sends)}`)
  const after4 = await k.rows('CNDB')
  const was = new Map(before4.map((r) => [`${r.size}@${r.startAt}`, r]))
  const off: string[] = []
  let halved = 0
  let kept = 0
  for (const r of after4) {
    const w = was.get(`${r.size}@${r.startAt}`)
    if (w === undefined) continue
    const early = r.tradeDate < P
    if (early) halved++
    else kept++
    if (r.close !== (early ? w.close / 2 : w.close) || r.volume !== (early ? w.volume * 2 : w.volume)) off.push(`${r.size}@${r.startAt}`)
  }
  c.ok(off.length === 0 && halved > 0 && kept > 0, `every candle before ${P} is halved once and its volume doubled, in both sizes (${halved}); the ${kept} of ${P} and today are as they were: ${off.slice(0, 3)}`)
  const jan29 = after4.find((r) => r.size === '30m' && r.startAt === slotAt('2027-01-29', '10:00'))
  const splitDay = after4.find((r) => r.size === '30m' && r.startAt === slotAt(P, '10:00'))
  c.ok(jan29?.close === 1_518_400 && jan29.volume === 2240 && splitDay?.close === 3_040_800 && splitDay.volume === 1120,
    `2027-01-29 10:00: 303.68 became 151.84 and its volume 1120 became 2240; the split day's own 10:00 candle stays 304.08 with volume 1120: ${JSON.stringify([jan29, splitDay])}`)
  c.ok(after4.length === before4.length + 1 && after4.some((r) => r.size === '30m' && r.startAt === slotAt(T, '11:00')), "the answer's own new candle (11:00) is stored")
  c.ok((await repos.priceHistoryRepo.listForTicker('CNDB'))[0]!.close === dailyClose('CNDB', '2027-01-19') / 2n, "the split recorder refreshed CNDB's daily prices with it")

  // ---- 5. a candle of the past comes back doubled and no split is reported
  const terms = k.notice('terms-changed', 'CNDC')
  const sentTerms = () => k.sends.filter((m) => m === terms).length
  k.provider.scale.set('CNDC', { before: T, factor: 2 })
  const before5 = await k.rows('CNDC')
  s.at(T, '12:03:20')
  const r5 = await s.run()
  c.ok(r5.outcomes.CNDC === 'terms-changed' && r5.held === 1 && r5.stored === 3 && r5.failed === 0, `run at 12:03: CNDC is terms-changed, the others stored: ${JSON.stringify(r5)}`)
  c.ok(same(await k.rows('CNDC'), before5), 'nothing of its answer is stored: the 11:00 and 11:30 candles are missing, no stored candle is doubled')
  const rows5 = await s.status()
  c.ok(same(rows5.map((r) => [r.ticker, r.state]), [['CNDA', 'ok'], ['CNDB', 'ok'], ['CNDC', 'terms-changed'], ['CNDE', 'ok']]), `status route: CNDC terms-changed: ${JSON.stringify(rows5.map((r) => [r.ticker, r.state]))}`)
  c.ok(sentTerms() === 1 && k.sends.length === 2 && (await repos.settingsRepo.getAll()).barNoticeDay === T, `exactly one message went out, naming CNDC; the day ${T} is remembered`)
  const feed = (await jsonOf(await c.req('GET', '/notifications?limit=50', undefined, c.token))).entries as { text: string }[]
  c.ok(feed.filter((e) => e.text === terms).length === 1, 'the notices feed holds it once')
  s.at(T, '12:33:20')
  const r5b = await s.run()
  c.ok(r5b.outcomes.CNDC === 'terms-changed' && sentTerms() === 1, 'a second run the same day: still terms-changed, no second message')
  s.at(T1, '04:33:20')
  const r5c = await s.run()
  c.ok(r5c.outcomes.CNDC === 'terms-changed' && r5c.outcomes.CNDA === 'stored' && sentTerms() === 2 && (await repos.settingsRepo.getAll()).barNoticeDay === T1,
    `the first run of the next trading day sends it again while it lasts: ${sentTerms()} messages, day ${T1}`)
  s.at(T1, '05:03:20')
  await s.run()
  c.ok(sentTerms() === 2, 'and only once that day')
  const restarted5 = await s.restartedStatus()
  c.ok(restarted5.find((r) => r.ticker === 'CNDC')?.state === 'terms-changed' && restarted5.every((r) => r.ticker === 'CNDC' || r.state === 'ok'),
    `a restarted server (no run of the job in memory) still shows CNDC as terms-changed, from the hold the database keeps: ${JSON.stringify(restarted5.map((r) => [r.ticker, r.state]))}`)

  // ---- 6. a ticker whose newest candle and backfill mark are both old: a 5d answer that cannot be compared (a gap, nothing stored) before 08:00, then 60d
  const seedStart = slotAt('2027-01-27', '10:30')
  const seed: IntradayBar = { startAt: seedStart, endAt: seedStart + 1800, tradeDate: '2027-01-27', session: 'regular', open: 529_000n, high: 529_600n, low: 528_800n, close: 529_200n, volume: 1_130n }
  await repos.priceBarRepo.tickers.ensure('CNDD', 'owner')
  c.ok((await repos.priceBarRepo.store('CNDD', '30m', [seed], T1, '')) === 'stored', 'CNDD: one candle of 2027-01-27 stored')
  await repos.priceBarRepo.tickers.markBackfilled('CNDD', '30m')
  await pool.query("UPDATE price_bar_tickers SET backfilled_30m_at = '2020-01-01 00:00:00' WHERE ticker = 'CNDD'")
  c.ok((await s.setTickers('cndb, cndc, cnde, cndd')) === 200, 'barTickers gains cndd -> 200')
  s.at(T1, '05:10:00')
  const row6 = (await s.status()).find((r) => r.ticker === 'CNDD')
  c.ok(row6?.state === 'behind' && row6.count30m === 1, `status route before the run: CNDD is behind (its newest candle is 2027-01-27): ${JSON.stringify(row6)}`)
  s.at(T1, '05:33:20')
  const from6 = k.provider.requests.length
  const r6 = await s.run()
  c.ok(same(k.since(from6), ['CNDA 30m 5d', 'CNDB 30m 5d', 'CNDC 30m 5d', 'CNDE 30m 5d', 'CNDD 30m 5d']) && r6.backfilled === 0 && r6.outcomes.CNDD === 'gap' && r6.held === 2, `run at 05:33: before 08:00 every request is 5d, CNDD's answer is a gap and CNDC's is still terms-changed: ${k.since(from6)} ${JSON.stringify(r6)}`)
  c.ok((await k.rows('CNDD', '30m')).length === 1, "the 5d answer is not appended beside the one stored candle: it cannot be compared with it, so nothing of it is stored")
  c.ok((await repos.priceBarRepo.tickers.get('CNDD'))?.backfilled30m === false, 'its old backfill mark is cleared: the need for a 60d outlives the 5d request')
  c.ok((await s.status()).find((r) => r.ticker === 'CNDD')?.state === 'behind' && (await k.rows('CNDD', '30m')).every((r) => r.tradeDate !== '2027-01-22'), 'status route: CNDD is behind (an unmarked ticker with old candles is behind, not backfilling), and its hole of 2027-01-22 is still there')
  s.at(T1, '08:03:20')
  const from6b = k.provider.requests.length
  const r6b = await s.run()
  c.ok(same(k.since(from6b), ['CNDA 30m 5d', 'CNDB 30m 5d', 'CNDC 30m 60d', 'CNDE 30m 5d', 'CNDD 30m 60d', 'CNDD 1h 730d']) && r6b.backfilled === 1, `run at 08:03: CNDC (held, mark cleared by its terms-changed answers) and CNDD ask for 60d; only CNDD stores, then takes its 1-hour backfill: ${k.since(from6b)}`)
  const marks6 = await repos.priceBarRepo.tickers.get('CNDD')
  c.ok(marks6?.backfilled30m === true && marks6.backfilled1h === true && (await k.rows('CNDD', '30m')).filter((r) => r.tradeDate === '2027-01-22').length === 30, 'CNDD is marked and the hole of 2027-01-22 is filled (30 candles)')
  const row6b = (await s.status()).find((r) => r.ticker === 'CNDD')
  c.ok(row6b?.state === 'ok' && row6b.oldest30m === iso(slotAt('2027-01-19', '04:00')), `status route: CNDD is ok, back to 2027-01-19: ${JSON.stringify(row6b)}`)

  // ---- 7. a day the market is closed
  const counts7 = (await s.status()).map((r) => [r.ticker, r.count30m, r.count1h])
  s.at(HOLIDAY, '10:03:20')
  const from7 = k.provider.requests.length
  c.ok((await runPriceBars(k.deps)) === 'closed' && k.since(from7).length === 0, `${HOLIDAY} (a holiday): the run answers closed and requests nothing`)
  c.ok(same((await s.status()).map((r) => [r.ticker, r.count30m, r.count1h]), counts7), 'and stores nothing')

  // ---- 8. the status route: every state seen, counts as stored
  s.at(T1, '08:10:00')
  const rows8 = await s.status()
  c.ok(same(rows8.map((r) => [r.ticker, r.source, r.state]), [['CNDA', 'run', 'ok'], ['CNDB', 'owner', 'ok'], ['CNDC', 'owner', 'terms-changed'], ['CNDD', 'owner', 'ok'], ['CNDE', 'owner', 'ok']]),
    `status route: one row per collected ticker, in order: ${JSON.stringify(rows8.map((r) => [r.ticker, r.state]))}`)
  const stored = await Promise.all(rows8.map(async (r) => [r.count30m, r.count1h, (await k.rows(r.ticker, '30m')).length, (await k.rows(r.ticker, '1h')).length]))
  c.ok(stored.every(([a, b, x, y]) => a === x && b === y && a! > 0 && b! > 0), `its counts are the rows of price_bars: ${JSON.stringify(stored)}`)
  c.ok(k.provider.violations.length === 0, 'every chart request asked for events=splits, and every candles request for includePrePost=true')
  c.ok(['ok', 'backfilling', 'behind', 'terms-changed'].every((st) => s.seen.has(st)), `the four states were each shown at least once: ${[...s.seen]}`)
  await checkPriceBarsEnd(s)
}
