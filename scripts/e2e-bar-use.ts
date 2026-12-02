/**
 * Candles for simulations, the last step of the candle story (e2e-split-calendar.ts calls it), on tickers of its own (SIMA, SIMB) over the days after
 * the split calendar story's, on the same clock and fake provider, through the real app (the ready and collect routes, the settings and status routes),
 * the real job `runPriceBars` and the real daily check `runBarRemoval` with `broadcastNotice`; no direct write. D is the day of the first collect,
 * U = D + 53 days:
 *   day D       SIMA is collected on demand, one size a request (ready: both needed, then both done; the status route says source `sim`); SIMB the same
 *               and then put on the owner's list; an unknown symbol answers 404 and leaves no row
 *   day D + 1   the job serves both (SIMA with no run on it, the owner's list without it)
 *   day U       the check tells of SIMA, once (the message compared with the catalog and with the sentence of the spec), the status route carries
 *               `removeOn` for SIMA and none for SIMB, a second check sends nothing; a collect of SIMA clears `removeOn`
 *   day U + 53  the check tells of SIMA again; U + 59: nothing; the first trading day from U + 60: the job does not serve SIMA, which reads
 *               `not-collected`, and the check removes its candles and its row with no message, SIMB's candles untouched and SIMB never told
 * The unknown symbol is ZZZY, not ZZZX: the earlier step keeps ZZZX's row, so that "no row is left" could not be told from it.
 * The story's other tickers (rows of the earlier steps, which no run or list keeps) are put on the owner's list around each check, so that only
 * SIMA is idle; the list is put back to SIMB alone before the job runs.
 * The step ends by calling the Infinite Buying simulator story (e2e-ib-sim.ts), on tickers and days of its own.
 */
import { addDays, isTradingDay, nextTradingDay, type ISODate } from '../packages/calendar/src/index'
import { t } from '../packages/telegram/src/i18n'
import { runBarRemoval } from '../apps/server/src/pipeline/bar-removal'
import { tradingDay, type StatusRow, type Story } from './e2e-price-bars-kit'
import { jsonOf } from './e2e-ctx'
import { checkIbSim } from './e2e-ib-sim'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const D: ISODate = tradingDay(91)

export async function checkBarUse(s: Story): Promise<void> {
  const { c, k, repos } = s
  const row = async (ticker: string): Promise<StatusRow | undefined> => (await s.status()).find((r) => r.ticker === ticker)
  const ready = async (ticker: string) => jsonOf(await c.req('GET', `/price-bars/${ticker}/ready`, undefined, c.token))
  const collect = (ticker: string, size: string) => c.req('POST', `/price-bars/${ticker}/collect`, { size }, c.token)
  const removalText = (tickers: string, date: ISODate) => t('bars-removal', 'en', { tickers, date })
  const literal = (tickers: string, date: ISODate) =>
    `The price candles of these unused tickers will be removed on ${date}, 7 days from now: ${tickers}. To keep a ticker's candles, start a run on it, add it to the list on the Settings page, or run a simulation on it.`
  /** The daily check at 09:45 of `day`, with every row but SIMA kept in use by the owner's list (put back to SIMB alone after it). */
  const check = async (day: ISODate) => {
    s.at(day, '09:45:00')
    const others = (await s.status()).map((r) => r.ticker).filter((x) => x !== 'SIMA')
    c.ok((await s.setTickers([...new Set([...others, 'SIMB'])].join(' '))) === 200, `barTickers is the story's other tickers (${others.length}) while the check of ${day} runs -> 200`)
    const before = k.sends.length
    const result = await runBarRemoval(k.deps)
    const msgs = k.sends.slice(before)
    c.ok((await s.setTickers('simb')) === 200, "barTickers is 'simb' again -> 200")
    return { result, msgs }
  }

  // ---- 1. day D: SIMA and SIMB collected on demand
  c.ok(D > tradingDay(90), `${D} is a day after the split calendar story's last day`)
  s.at(D, '10:03:20')
  c.ok(same(await ready('sima'), { bars30m: 'needed', bars1h: 'needed', held: false }), 'GET /api/price-bars/sima/ready: both steps are needed, not held')
  for (const ticker of ['SIMA', 'SIMB']) {
    const lower = ticker.toLowerCase()
    const first = await collect(lower, '30m')
    const count30m = (await k.rows(ticker, '30m')).length
    const body30m = await jsonOf(first)
    c.ok(first.status === 200 && body30m.ok === true && body30m.count === count30m && count30m > 300, `POST /price-bars/${lower}/collect 30m -> 200 { ok, count: ${count30m} } (the 30-minute candles price_bars holds)`)
    const second = await collect(lower, '1h')
    const count1h = (await k.rows(ticker, '1h')).length
    const body1h = await jsonOf(second)
    c.ok(second.status === 200 && body1h.ok === true && body1h.count === count1h && count1h > 100, `POST /price-bars/${lower}/collect 1h -> 200 { ok, count: ${count1h} }`)
    c.ok(same(await ready(lower), { bars30m: 'done', bars1h: 'done', held: false }), `GET /price-bars/${lower}/ready: both steps are done`)
  }
  const rows1 = await s.status()
  c.ok(['SIMA', 'SIMB'].every((x) => rows1.find((r) => r.ticker === x)?.source === 'sim' && rows1.find((r) => r.ticker === x)?.state === 'ok'), 'the status route lists SIMA and SIMB with the source sim, ok')
  c.ok((await s.setTickers('simb')) === 200, "SIMB is put on the owner's list: barTickers 'simb' -> 200")

  // ---- 2. day D: a symbol the provider does not know
  const unknown = await collect('zzzy', '30m')
  c.ok(unknown.status === 404 && (await jsonOf(unknown)).error === 'unknown-symbol' && (await row('ZZZY')) === undefined && (await k.rows('ZZZY')).length === 0, 'POST /price-bars/zzzy/collect -> 404 unknown-symbol, and no row of ZZZY is left')

  // ---- 3. day D + 1: the job serves SIMA with no run on it and the owner's list without it
  const d1 = nextTradingDay(D)
  s.at(d1, '04:33:20')
  const run = await s.run()
  c.ok(run.outcomes.SIMA === 'stored' && run.outcomes.SIMB === 'stored', `the run of ${d1} serves SIMA (a sim ticker) and SIMB: ${JSON.stringify(run.outcomes)}`)
  const runs = [...(await repos.runRepo.list()), ...(await repos.vrRunRepo.list()), ...(await repos.ibRunRepo.list())]
  c.ok(runs.every((r) => r.ticker !== 'SIMA') && same((await jsonOf(await c.req('GET', '/settings', undefined, c.token))).barTickers, ['SIMB']), "no run of any strategy is on SIMA and the owner's list is SIMB alone")
  c.ok((await row('SIMA'))?.source === 'sim' && (await k.rows('SIMA', '30m')).some((r) => r.tradeDate === d1), 'SIMA keeps the source sim and has candles of the new day')

  // ---- 4. day U: the check tells of SIMA, once
  const U = addDays(D, 53)
  const simaCount = (await k.rows('SIMA')).length
  const day4 = await check(U)
  c.ok(typeof day4.result === 'object' && day4.result.told === 1 && day4.result.removed === 0, `the check of ${U} tells of one ticker and removes none: ${JSON.stringify(day4.result)}`)
  c.ok(same(day4.msgs, [removalText('SIMA', addDays(D, 60))]) && same(day4.msgs, [literal('SIMA', addDays(D, 60))]),
    `one message, about SIMA, the catalog's text and the spec's sentence: ${JSON.stringify(day4.msgs)}`)
  s.at(U, '09:45:00')
  const rows4 = await s.status()
  c.ok(rows4.find((r) => r.ticker === 'SIMA')?.removeOn === addDays(D, 60) && rows4.find((r) => r.ticker === 'SIMB')?.removeOn === null, `the status route: SIMA is removed on ${addDays(D, 60)}, SIMB has no removeOn`)
  const again = await check(U)
  c.ok(typeof again.result === 'object' && again.result.told === 0 && again.msgs.length === 0 && (await k.rows('SIMA')).length === simaCount, 'a second check the same day sends nothing and removes nothing')

  // ---- 5. day U: a collect clears removeOn
  s.at(U, '10:03:20')
  const renewed = await collect('sima', '30m')
  c.ok(renewed.status === 200 && (await jsonOf(renewed)).ok === true && (await row('SIMA'))?.removeOn === null, 'POST /price-bars/sima/collect 30m on day U -> 200, and removeOn is cleared')

  // ---- 6. day U + 53: told again, once
  const U53 = addDays(U, 53)
  const day6 = await check(U53)
  c.ok(typeof day6.result === 'object' && day6.result.told === 1 && day6.result.removed === 0 && same(day6.msgs, [removalText('SIMA', addDays(U, 60))]) && same(day6.msgs, [literal('SIMA', addDays(U, 60))]),
    `the check of ${U53} tells of SIMA again, once, with the new last use ${U}: ${JSON.stringify(day6.msgs)}`)

  // ---- 7. the first trading day from U + 60: the candles are removed
  const before59 = (await k.rows('SIMA')).length
  const day59 = await check(addDays(U, 59))
  c.ok(typeof day59.result === 'object' && day59.result.removed === 0 && day59.msgs.length === 0 && (await k.rows('SIMA')).length === before59 && (await row('SIMA')) !== undefined, `the check of ${addDays(U, 59)}, one day early, removes nothing and says nothing`)
  const last = isTradingDay(addDays(U, 60)) ? addDays(U, 60) : nextTradingDay(addDays(U, 60))
  const simb = await k.rows('SIMB')
  s.at(last, '04:33:20')
  const run7 = await s.run()
  c.ok(run7.outcomes.SIMA === undefined && run7.outcomes.SIMB !== undefined && (await row('SIMA'))?.state === 'not-collected', `the run of ${last} does not serve SIMA, which reads not-collected: ${JSON.stringify(run7.outcomes)}`)
  const sends7 = k.sends.length
  const day7 = await check(last)
  c.ok(typeof day7.result === 'object' && day7.result.removed === 1 && day7.result.told === 0 && day7.msgs.length === 0 && k.sends.length === sends7, `the check of ${last} removes one ticker and sends nothing: ${JSON.stringify(day7.result)}`)
  c.ok((await k.rows('SIMA')).length === 0 && (await row('SIMA')) === undefined, 'no candle and no row of SIMA is left')
  const simbAfter = await k.rows('SIMB')
  c.ok(simbAfter.length === simb.length && same(simbAfter, simb) && (await row('SIMB'))?.removeOn === null, "SIMB's candles are as they were")
  c.ok(k.sends.every((m) => !(m.startsWith('The price candles of these unused tickers') && m.includes('SIMB'))), 'SIMB was never told')
  c.ok(k.provider.violations.length === 0, 'every request of the candle use story asked for events=splits, and every candles request for includePrePost=true')
  await checkIbSim(s)
}
