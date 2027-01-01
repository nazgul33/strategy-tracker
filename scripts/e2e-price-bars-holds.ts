/**
 * The candle holds step of the intraday candles e2e (e2e-price-bars-end.ts calls it last), on the tickers of the earlier steps: one past
 * candle that the provider revises to 60% of its close (CNDA: stored as usual, no hold, the stored candle stays); a held ticker that
 * is started again (CNDE: held by a provider's changed prices, `POST /api/price-bars/CNDE/restart`, its candles fetched again from
 * the next run on, and the split that held it reported afterwards: recorded, no candle adjusted a second time); and
 * CNDC, held since step 5, whose stored candles no 30-minute answer overlaps once the clock is far enough (its `5d` answer asks
 * nothing and leaves it held; its `60d` answer compares nothing of the held days and leaves it held while the provider reports no split;
 * once it reports the split the `5d` run still leaves CNDC held, and the `60d` run records it, adjusts the stored candles for it, releases the
 * hold because a recorded split explains it, and stores its answer; the next morning's first message tells the release).
 * It ends by calling the split calendar story (e2e-split-calendar.ts), on tickers and days of its own.
 */
import { nextTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { iso, P, priceCents, slotAt, T, T1, T2, TICKER, tradingDay, type StatusRow, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'
import { checkSplitCalendar } from './e2e-split-calendar'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const T3: ISODate = nextTradingDay(T2)
/** A day so far on that the 60 session windows of a `60d` answer (the 14th to the 73rd of the provider's days) hold none of CNDC's stored days (the 1st to the 11th). */
const FAR: ISODate = tradingDay(72)
const FAR1: ISODate = nextTradingDay(FAR)

export async function checkPriceBarsHolds(s: Story): Promise<void> {
  const { c, k, repos, pool } = s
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

  // the provider now reports the 1-for-3 reverse split that held CNDE, dated T3, the day it was started again: its candles were fetched after that
  // (in the provider's terms of the day, which had the split in them already), so recording it must not adjust them a second time
  const before12d = await k.rows('CNDE')
  const [restartedOn] = (await pool.query("SELECT DATE_FORMAT(restarted_on, '%Y-%m-%d') AS day FROM price_bar_tickers WHERE ticker = ?", ['CNDE'])) as [{ day: string | null }[], unknown]
  c.ok(restartedOn[0]?.day === T3, `the restart kept its day, ${T3} (the clock of the HTTP deps): ${JSON.stringify(restartedOn)}`)
  k.provider.announced.set('CNDE', [{ date: T3, numerator: 1, denominator: 3 }])
  s.at(T3, '08:33:20')
  const sends12d = k.sends.length
  const warnings12: string[] = []
  const warn12 = console.warn
  console.warn = (...a: unknown[]) => { warnings12.push(a.join(' ')) }
  let r12d
  try {
    r12d = await s.run()
  } finally {
    console.warn = warn12
  }
  c.ok(r12d.outcomes.CNDE === 'stored' && r12d.held === 1 && r12d.outcomes.CNDC === 'terms-changed', `run at 08:33: CNDE stored as usual (only CNDC is held): ${JSON.stringify(r12d)}`)
  const split12 = await repos.priceSplitRepo.listForTicker('CNDE')
  c.ok(split12.length === 1 && split12[0]!.effectiveOn === T3 && split12[0]!.numerator === 1 && split12[0]!.denominator === 3 && split12[0]!.source === 'provider', `the split is recorded as the provider's: 1-for-3 from ${T3}`)
  // as any provider's split of a ticker with no stored daily price before it: recorded with no refresh and no message
  c.ok(k.sends.length === sends12d, `it is recorded as any other split of a ticker with no stored daily price, with no message: ${JSON.stringify(k.sends.slice(sends12d))}`)
  const after12d = await k.rows('CNDE')
  const was12d = new Map(before12d.map((r) => [`${r.size}@${r.startAt}`, r]))
  const moved12 = after12d.filter((r) => { const w = was12d.get(`${r.size}@${r.startAt}`); return w !== undefined && (w.close !== r.close || w.volume !== r.volume) })
  c.ok(after12d.length >= before12d.length && before12d.some((r) => r.size === '1h') && before12d.some((r) => r.tradeDate < T3) && moved12.length === 0, `no candle of CNDE, of either size (${before12d.length}), was adjusted by the record: ${moved12.slice(0, 3).map((r) => `${r.size}@${r.startAt}`)}`)
  const strays12d = after12d.filter((r) => r.close !== priceCents('CNDE', r.tradeDate, r.startAt, 0) * (r.tradeDate < T3 ? 300 : 100))
  c.ok(strays12d.length === 0, `every candle is still the provider's figure, three times for the days before ${T3}: ${strays12d.slice(0, 3).map((r) => `${r.size}@${r.startAt}`)}`)
  const line12 = warnings12.filter((w) => w.includes('not applied to CNDE'))
  c.ok(line12.length === 1 && line12[0]!.includes(`split of ${T3}`) && line12[0]!.includes(`started again on ${T3}`), `one log line says the split was not applied: ${JSON.stringify(line12)}`)
  const row12d = await row('CNDE')
  c.ok(row12d.state === 'ok' && row12d.hold === null && (await repos.priceBarRepo.tickers.get('CNDE'))?.held === false, `status route: CNDE is ok, not held: ${JSON.stringify(row12d)}`)

  // ---- 13. CNDC, held since step 5, with no 30-minute answer that overlaps its stored candles: only a recorded split that adjusted its days ends the hold (or "Start again")
  // A split releases only when recorded strictly after the hold, both stamped to the second: the hold moves back so they never share one.
  await pool.query("UPDATE price_bar_tickers SET held_at = held_at - INTERVAL 1 DAY WHERE ticker = 'CNDC'")
  const hold13 = (await row('CNDC')).hold
  // the hold counts the candles up to the day of the newest one that differed: the 15 candles dated after it (2027-02-02, which came back as stored) are no evidence and no longer counted (315 before the scoped rule)
  c.ok(hold13 !== null && hold13.compared === 300 && hold13.differed === 300 && hold13.factorPpm === 2_000_000 && !Number.isNaN(Date.parse(hold13.since)), `CNDC's hold keeps what its last answer showed (300 of the 300 stored candles up to the newest one that differed, the ten days before 2027-02-02, came back at x2.00): ${JSON.stringify(hold13)}`)
  c.ok((await repos.priceBarRepo.tickers.get('CNDC'))?.heldThrough === P, `and the day it kept is ${P}, the newest day that differed`)
  // the other tickers are left out of what follows: the run of CNDA is closed, the owner's list is CNDC alone
  const run = (await repos.runRepo.list()).find((r) => r.ticker === TICKER)!
  c.ok((await c.req('PATCH', `/mr/runs/${run.id}`, { status: 'closed' }, c.token)).status === 200 && (await s.setTickers('cndc')) === 200, `the run of ${TICKER} is closed and the owner's list is cndc alone: CNDC is the only ticker collected`)
  const rows13 = await k.rows('CNDC')
  const newest13 = rows13.at(-1)!.tradeDate
  c.ok(newest13 === T && tradingDay(72 - 59) > newest13, `CNDC's newest stored day is ${newest13}; the 60 days of a 60d answer on ${FAR} start at ${tradingDay(72 - 59)}, so no answer overlaps what is stored`)
  const sentTerms13 = () => k.sends.filter((m) => m === k.notice('terms-changed', 'CNDC')).length
  const sends13 = sentTerms13()
  // the provider answers every price of every day at twice the stored terms and has reported no split
  k.provider.scale.set('CNDC', { before: '2099-01-01', factor: 2 })
  for (const [hms, range, asked] of [['05:33:20', '5d', ['CNDC 30m 5d']], ['08:03:20', '60d', ['CNDC 1d', 'CNDC 30m 60d']]] as const) {
    s.at(FAR, hms)
    const from = k.provider.requests.length
    const r = await s.run()
    c.ok(r.tickers === 1 && r.outcomes.CNDC === 'terms-changed' && r.held === 1, `run at ${hms} on ${FAR}: CNDC stays held: ${JSON.stringify(r)}`)
    c.ok(same(k.since(from), asked), `${range === '5d' ? 'the 5d answer is asked for and no daily price (a held ticker\'s 5d call asks none)' : 'one daily request (guard 3\'s), then the 60d candles, which compare nothing of the held days and are not stored'}: ${k.since(from)}`)
    c.ok(same(await k.rows('CNDC'), rows13), 'nothing of its answer is stored')
  }
  const held13 = await row('CNDC')
  c.ok(held13.state === 'terms-changed' && same(held13.hold, hold13) && sentTerms13() === sends13 + 1, `status route: still held with the same hold; one message on ${FAR}: ${JSON.stringify(held13)}`)

  // the provider reports the split (a 1-for-2 reverse split dated T1): the 5d run still leaves it held (and never behind); the 60d run records it,
  // adjusts what is stored, finds the split recorded after the hold that fits its factor (x2), releases the ticker and stores the answer
  k.provider.announced.set('CNDC', [{ date: T1, numerator: 1, denominator: 2 }])
  s.at(FAR1, '04:33:20')
  const from13 = k.provider.requests.length
  const r13 = await s.run()
  c.ok(r13.outcomes.CNDC === 'terms-changed' && r13.held === 1 && same(k.since(from13), ['CNDC 30m 5d']), `run at 04:33 on ${FAR1}: the 5d run asks for nothing else and CNDC is still held: ${JSON.stringify(r13)} ${k.since(from13)}`)
  c.ok((await repos.priceSplitRepo.listForTicker('CNDC')).length === 0 && same(await k.rows('CNDC'), rows13), 'no split is recorded yet and nothing is stored or adjusted')
  const still13 = await row('CNDC')
  c.ok(still13.state === 'terms-changed' && still13.why === null && same(still13.hold, hold13), `status route: still stopped, never behind, the same hold: ${JSON.stringify(still13)}`)
  c.ok(k.sends.at(-1) === k.notice('terms-changed', 'CNDC') && sentTerms13() === sends13 + 2, `the first message of the day is the terms-changed line: ${JSON.stringify(k.sends.at(-1))}`)

  s.at(FAR1, '08:03:20')
  const from13b = k.provider.requests.length
  const sends13b = k.sends.length
  const warnings13: string[] = []
  const warn13 = console.warn
  console.warn = (...a: unknown[]) => { warnings13.push(a.join(' ')) }
  let r13b
  try {
    r13b = await s.run()
  } finally {
    console.warn = warn13
  }
  c.ok(r13b.outcomes.CNDC === 'stored' && r13b.held === 0 && r13b.stored === 1 && r13b.failed === 0 && same(k.since(from13b), ['CNDC 1d', 'CNDC 30m 60d']), `run at 08:03: the 60d call records the split, compares nothing of the held days, and the recorded split that adjusted them releases CNDC, whose answer is stored: ${JSON.stringify(r13b).slice(0, 200)} ${k.since(from13b)}`)
  const line13 = warnings13.filter((w) => w.includes('hold released, a recorded split adjusted the held days'))
  c.ok(line13.length === 1 && line13[0]!.includes('CNDC 30m 60d') && line13[0]!.includes(`split ${T1} 1-for-2`) && line13[0]!.includes('factor 2000000') && line13[0]!.includes(`through ${P}`) && !warnings13.some((w) => w.includes('hold kept')), `one log line says the hold was released by the split: ${JSON.stringify(line13)}`)
  const splits13 = await repos.priceSplitRepo.listForTicker('CNDC')
  c.ok(splits13.length === 1 && splits13[0]!.effectiveOn === T1 && splits13[0]!.numerator === 1 && splits13[0]!.denominator === 2 && splits13[0]!.source === 'provider', `the split is recorded as the provider's: 1-for-2 from ${T1}`)
  c.ok(k.sends.length === sends13b, `no message goes out with it (CNDC has no stored daily price before the split): ${JSON.stringify(k.sends.slice(sends13b))}`)
  const was13 = new Map(rows13.map((r) => [`${r.size}@${r.startAt}`, r]))
  const all13 = await k.rows('CNDC')
  const adjusted = all13.filter((r) => was13.has(`${r.size}@${r.startAt}`))
  c.ok(adjusted.length === rows13.length && adjusted.every((r) => {
    const w = was13.get(`${r.size}@${r.startAt}`)!
    return r.close === w.close * 2 && r.volume === Math.floor(w.volume / 2)
  }), `every stored candle of both sizes (${adjusted.length}) is adjusted once: price x2, volume halved`)
  const strays = all13.filter((r) => r.close !== priceCents('CNDC', r.tradeDate, r.startAt, 0) * 200)
  c.ok(all13.length > rows13.length && all13.some((r) => !was13.has(`${r.size}@${r.startAt}`) && r.tradeDate >= FAR) && strays.length === 0, `its answer is stored beside them (${rows13.length} candles before, ${all13.length} after), and every stored candle is in the provider's terms: ${strays.slice(0, 3).map((r) => `${r.size}@${r.startAt}`)}`)
  const row13 = await row('CNDC')
  const state13 = await repos.priceBarRepo.tickers.get('CNDC')
  c.ok(row13.state !== 'terms-changed' && row13.hold === null && state13?.held === false && state13.heldThrough === null, `status route: CNDC is not held, with no hold and no day kept: ${JSON.stringify(row13)}`)
  c.ok(k.provider.violations.length === 0, 'every request of the holds step asked for events=splits, and every candles request for includePrePost=true')

  // the release is told once, by the first message of the next trading morning. That is the day the split calendar story starts on (the
  // trading day after FAR1): the run is at 04:03, before its first step (04:05), so the clock keeps going forward, and the day's message
  // is then this one, so the split calendar story's own first day sends nothing it did not send before
  const sends13c = k.sends.length
  s.at(tradingDay(74), '04:03:20')
  const r13c = await s.run()
  c.ok(r13c.outcomes.CNDC === 'stored' && same(k.sends.slice(sends13c), [t('bars-released', 'en', { tickers: 'CNDC' })]), `the next morning's first message holds bars-released with CNDC, once: ${JSON.stringify(k.sends.slice(sends13c))}`)
  await checkSplitCalendar(s)
}
