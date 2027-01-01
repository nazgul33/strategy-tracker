/**
 * The runs and states of the demo seed that show the candle health and the split calendar (see demo-seed.ts): H, an IB run blocked by a listed
 * split; I, an early take-profit seen by a candle; J, a take-profit filled after the close, seen by a post-market candle and booked, with today's
 * orders cancelled by a pause; and the states: DEMOX held for changed prices, DEMOY failing, a refused calendar read.
 * The provider is fake, so the candles, holds and outcomes are stored through the repositories, not fetched.
 */
import { addDays, type ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import type { IntradayBar } from '../packages/market-data/src/intraday'
import { addTradingDays } from '../apps/server/src/domain/split-calendar'
import { SPLIT_CALENDAR_REFUSAL, judgeRead, readRefusal, type RefusalState } from '../apps/server/src/domain/split-calendar-refusal'
import { etTime } from '../apps/server/src/wire/deps'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import {
  bookAssumed, check, closeOf, closeStory, createRun, find, firstBuy, mainOnly, morningOf, openStory, playDay, price, prices, sentOn, TICK, usdS, type Made, type Shared,
} from './demo-seed-kit'
import { ibRunLog } from './ib-run-log'

const HALF_HOUR = 1800

/** New York wall time `hhmm` of `date` as an instant, in either offset (the seed's `--at` may be in winter or summer time). */
function nyInstant(date: ISODate, hhmm: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const [h, min] = hhmm.split(':').map(Number) as [number, number]
  for (const offset of [4, 5]) {
    const at = new Date(Date.UTC(y, m - 1, d, h + offset, min))
    if (etTime(at) === hhmm) return at
  }
  throw new Error(`no ${hhmm} New York on ${date}`)
}

/** A 30-minute candle that starts at New York time `hhmm` of `date`: open, low and close `at`, the high as given. */
function candle(date: ISODate, hhmm: string, session: IntradayBar['session'], at: bigint, high: bigint): IntradayBar {
  const startAt = nyInstant(date, hhmm).getTime() / 1000
  return { startAt, endAt: startAt + HALF_HOUR, tradeDate: date, session, open: at, high, low: at, close: at, volume: 1_000n }
}

/** The three days every story of this module plays: a first buy, then two days of the main row only. */
async function threeDays(s: Shared, st: ReturnType<typeof openStory>): Promise<void> {
  await createRun(st, s.P(3))
  await playDay(st, s.P(3), firstBuy)
  await playDay(st, s.P(2), mainOnly)
  await playDay(st, s.P(1), mainOnly)
}

// ---- H: a run blocked by a listed split -----------------------------------------------------------------------------------------------
export async function storyH(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOH', 'H: blocked by a listed split')
  await threeDays(s, st)
  // the calendar lists a 1-for-10 split of DEMOH for today and a 2-for-1 of DEMOA five trading days on
  await s.repos.splitCalendarRepo.applyAnswer('nasdaq', addDays(s.today, -14), [
    { symbol: 'DEMOH', effectiveOn: s.today, numerator: 1, denominator: 10, ratioText: '1 : 10' },
    { symbol: 'DEMOA', effectiveOn: addTradingDays(s.today, 5), numerator: 2, denominator: 1, ratioText: '2 : 1' },
  ])
  st.pre[s.today] = st.closes[s.P(1)]!
  st.k.clock(s.today, '04:30')
  const counts: any = await st.k.job(s.today)
  check(counts.skipped === 1, `DEMOH ${s.today}: the 04:30 job skipped the run for the listed split (${JSON.stringify(counts)})`)
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'H', look: `Run page: the banner "split expected" with ${s.today} and 1 : 10, no orders; Settings: DEMOH waiting, DEMOA upcoming (${addTradingDays(s.today, 5)})` }
}

// ---- I: an early take-profit seen by a candle -----------------------------------------------------------------------------------------
export async function storyI(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOI', 'I: early take-profit seen by a candle')
  await threeDays(s, st)
  // The kit's clock is New York in winter time, so the send moment is set here from the day's real offset: the orders go out at 04:30 New York,
  // before the 04:30 and 05:00 candles end, and the 04:00 candle is over by then.
  const sendAt = nyInstant(s.today, '04:30')
  s.http.now = () => sendAt
  s.http.today = () => s.today
  st.pre[s.today] = st.closes[s.P(1)]!
  const counts: any = await runIbMorning({ ...st.k.deps(s.today), now: () => s.http.now!() }, { kind: 'early' })
  check(counts.sent === 1, `DEMOI ${s.today}: the 04:30 job sent the run's orders (${JSON.stringify(counts)})`)
  const tp = price(find(await sentOn(st, s.today), 'take-profit'))
  // every candle closes at the previous close (the candles agree with it); only the 05:00 pre-market one reaches the take-profit
  const prev = parseUsd(st.closes[s.P(1)]!)
  const bars = [candle(s.today, '04:00', 'pre', prev, prev + 100n), candle(s.today, '04:30', 'pre', prev, prev + 100n), candle(s.today, '05:00', 'pre', prev, tp + 100n)]
  await s.repos.priceBarRepo.tickers.ensure('DEMOI', 'run')
  if ((await s.repos.priceBarRepo.store('DEMOI', '30m', bars, s.today, '')) !== 'stored') throw new Error('DEMOI: the candles were not stored')
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'I', look: 'Run page: the early take-profit, assumed, seen by the 05:00 pre-market candle; Settings: DEMOI has 3 candles' }
}

// ---- J: a take-profit filled after the close ------------------------------------------------------------------------------------------
export async function storyJ(s: Shared): Promise<Made> {
  const st = openStory(s, 'DEMOJ', 'J: take-profit after the close')
  await createRun(st, s.P(4))
  await playDay(st, s.P(4), firstBuy)
  await bookAssumed(st, s.P(4))
  for (const n of [3, 2]) {
    await playDay(st, s.P(n), mainOnly)
    await bookAssumed(st, s.P(n))
  }
  // Friday: the close is 0.50 under the main row and the regular session's high stays 0.30 over the close, under the take-profit; only the
  // 16:00 post-market candle reaches the take-profit, so its limit sell is judged filled after the close. The owner types it.
  const fri = s.P(1)
  // The orders of that day are stamped with the story's clock, so that the 16:00 candle comes after them (the kit's job stamps the real time).
  st.pre[fri] = st.closes[s.P(2)]!
  st.k.clock(fri, '04:30')
  const counts: any = await runIbMorning({ ...st.k.deps(fri), now: () => s.http.now!() }, { kind: 'early' })
  check(counts.sent === 1, `DEMOJ ${fri}: the 04:30 job sent the run's orders (${JSON.stringify(counts)})`)
  const orders = await sentOn(st, fri)
  const main = price(find(orders, 'main'))
  await closeOf(st, fri, prices(main - 50n * TICK, main - 20n * TICK))
  const tp = price(find(orders, 'take-profit'))
  const close = parseUsd(st.closes[fri]!)
  const bars = [candle(fri, '15:30', 'regular', close, close + 30n * TICK), candle(fri, '16:00', 'post', close, tp + 100n)]
  await s.repos.priceBarRepo.tickers.ensure('DEMOJ', 'run')
  if ((await s.repos.priceBarRepo.store('DEMOJ', '30m', bars, s.today, '')) !== 'stored') throw new Error('DEMOJ: the candles were not stored')
  const view = (await st.k.detail()).plan.assumedDays.find((x: any) => x.date === fri)
  const filled = (view?.rows ?? []).filter((r: any) => r.outcome === 'filled')
  check(filled.some((r: any) => r.kind === 'take-profit' && r.place === 'after-close' && r.seen?.session === 'post'), `DEMOJ ${fri}: the take-profit is assumed filled after the close, seen by the post-market candle`)
  // The sell goes first, typed as the take-profit with the "after the close" box, then the buy at the close.
  for (const r of [...filled.filter((x: any) => x.side === 'sell'), ...filled.filter((x: any) => x.side === 'buy')]) {
    const body = { side: r.side, shares: r.shares, price: usdS(r.fillPrice), filledOn: fri, ...(r.kind === 'take-profit' ? { orderKind: 'take-profit', afterClose: true } : {}) }
    const res = await st.k.send('POST', `/ib/runs/${st.id}/fills`, body)
    check(res.status === 201, `DEMOJ ${fri}: typed ${r.side} ${r.shares} sh @ ${usdS(r.fillPrice)}${r.kind === 'take-profit' ? ' after the close' : ''} -> 201`)
  }
  await morningOf(st, s.today)
  // With today's orders out the owner pauses the run, which cancels the day, and resumes it at once: the day stays cancelled.
  st.k.clock(s.today, '04:40')
  for (const status of ['paused', 'active']) {
    const res = await st.k.send('PATCH', `/ib/runs/${st.id}`, { status })
    check(res.status === 200, `DEMOJ ${s.today}: PATCH status ${status} -> 200 (got ${res.status})`)
  }
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'J', look: `Fills tab: the take-profit sell of ${fri} is placed after the close; the 16:00 post-market candle reached its price. Today is cancelled (paused and resumed): run page, cycle view, day detail, the cancel notice` }
}

// ---- the states: a held ticker, a failing ticker, a refused calendar ------------------------------------------------------------------
export async function seedStates(s: Shared): Promise<void> {
  const { priceBarRepo, settingsRepo } = s.repos
  await settingsRepo.set('barTickers', 'DEMOX,DEMOY')
  for (const ticker of ['DEMOX', 'DEMOY']) {
    await priceBarRepo.tickers.ensure(ticker, 'owner')
    const at = parseUsd('20.00')
    const bars = [candle(s.P(1), '09:30', 'regular', at, at + 100n), candle(s.P(1), '10:00', 'regular', at, at + 100n)]
    if ((await priceBarRepo.store(ticker, '30m', bars, s.P(1), '')) !== 'stored') throw new Error(`${ticker}: the candles were not stored`)
    await priceBarRepo.tickers.markBackfilled(ticker, '30m')
  }
  // DEMOX: the past candles came back at twice the stored prices, held; DEMOY: four failed runs in a row
  await priceBarRepo.tickers.hold('DEMOX', { compared: 12, differed: 12, factorPpm: 2_000_000, through: s.P(1) })
  for (let i = 0; i < 4; i++) await priceBarRepo.tickers.recordOutcome('DEMOY', 'failed')
  // a refused calendar read: twelve upcoming keys the last answer lacked, no entries of them stored, nobody has answered
  const keys = Array.from({ length: 12 }, (_, i) => `DEMOR${i.toString(16).toUpperCase()}|${addDays(s.today, 10 + i)}`)
  const asked = s.at.toISOString()
  const state: RefusalState = { token: 'a1b2c3d4e5f6', since: asked, keys, listed: 15, missing: 12, askedAt: asked, answer: null, answeredAt: null }
  await settingsRepo.set(SPLIT_CALENDAR_REFUSAL, JSON.stringify(state))
}

// ---- the checks of this module: fifteen -------------------------------------------------------------------------------------------------
export async function verifySplits(s: Shared, made: Made[]): Promise<void> {
  const get = async (path: string): Promise<any> => {
    const res = await s.c.req('GET', path, undefined, s.c.token)
    if (res.status !== 200) throw new Error(`GET /api${path} -> ${res.status}`)
    return res.json()
  }
  const run = (label: string): Made => made.find((m) => m.label === label)!
  const [h, i, j] = [run('H'), run('I'), run('J')]
  const fills = (await get(`/ib/runs/${j.id}/fills`)) as any[]
  const sale = fills.find((f) => f.side === 'sell')
  const board = await get('/split-calendar')
  const entry = (ticker: string): any => board.entries.find((e: any) => e.ticker === ticker)
  const dh = await get(`/ib/runs/${h.id}`)
  const early = (await get(`/ib/runs/${i.id}`)).plan.early[0]
  const status = ((await get('/price-bars/status')).tickers as any[])
  const row = (ticker: string): any => status.find((r) => r.ticker === ticker)
  const sinceThen = new Date(s.at.getTime() + 30 * 86_400_000)
  const stored = readRefusal(await s.repos.settingsRepo.getAll())
  const dj = await get(`/ib/runs/${j.id}`)
  const jDay = (await get(`/ib/runs/${j.id}/cycles/1/days?offset=0&limit=10`)).days.find((d: any) => d.date === s.today)
  const jNotices = (await get(`/runs/${j.id}/notifications`)) as { text: string }[]
  const cancelHead = t('ib-day-cancelled-pause', 'en', { name: j.name, ticker: j.ticker, date: s.today })

  check(entry('DEMOH')?.effectiveOn === s.today && entry('DEMOH').state === 'waiting', `DEMOH: the split calendar lists its entry of ${s.today} as waiting`)
  check((await ibRunLog(get, h.id)).filter((e) => e.tradeDate === s.today && e.kind === 'skipped').length === 1, `DEMOH: the day log holds one skipped row on ${s.today}`)
  check(dh.plan.blocked === 'split-expected' && dh.plan.orders.length === 0 && dh.plan.expectedSplit?.effectiveOn === s.today
    && dh.plan.expectedSplit.numerator === 1 && dh.plan.expectedSplit.denominator === 10, `DEMOH: the plan is blocked, split-expected, for 1 : 10 on ${s.today}: ${JSON.stringify(dh.plan.expectedSplit)}`)
  check(entry('DEMOA')?.effectiveOn === addTradingDays(s.today, 5) && entry('DEMOA').state === 'upcoming', `DEMOA: its entry of ${addTradingDays(s.today, 5)} is listed as upcoming`)
  check(early?.why === 'assumed' && early.seen.session === 'pre' && early.seen.at === nyInstant(s.today, '05:00').toISOString(),
    `DEMOI: the early take-profit is assumed, seen by the 05:00 pre-market candle: ${JSON.stringify(early?.seen)}`)
  check((row('DEMOI')?.state === 'backfilling' || row('DEMOI')?.state === 'ok') && row('DEMOI').count30m === 3, `DEMOI: the status route lists 3 candles, ${row('DEMOI')?.state}`)
  check(fills.filter((f) => f.side === 'sell').length === 1 && sale.dayPart === 'after-close' && sale.filledOn === s.P(1), `DEMOJ: the one sell is the take-profit of ${s.P(1)}, placed after the close: ${JSON.stringify(sale)}`)
  check(dj.run.status === 'active' && dj.fixed?.cancelled?.cause === 'pause' && dj.sent === 'none' && dj.plan.blocked === 'cancelled',
    `DEMOJ: the run is active again and ${s.today} stays cancelled by the pause: ${JSON.stringify(dj.fixed?.cancelled)}, sent ${dj.sent}, blocked ${dj.plan.blocked}`)
  check(jDay?.cancelled === true && jNotices.filter((n) => n.text.startsWith(cancelHead)).length === 1, `DEMOJ: the cycle view marks ${s.today} cancelled and the cancel message is recorded once`)
  check(row('DEMOX')?.state === 'terms-changed' && row('DEMOX').hold?.factorPpm === 2_000_000, `DEMOX: terms-changed with the hold's figures: ${JSON.stringify(row('DEMOX')?.hold)}`)
  check(board.decisions.some((d: any) => d.kind === 'prices-changed' && d.ticker === 'DEMOX'), "DEMOX: the board's decisions hold prices-changed")
  check(row('DEMOY')?.state === 'failing' && row('DEMOY').why === 'request-failed', `DEMOY: failing, request-failed: ${row('DEMOY')?.state} ${row('DEMOY')?.why}`)
  check(board.refusal?.missing === 12 && board.refusal.examples.length === 5, `the board's refusal lacks 12 keys and shows 5 examples: ${JSON.stringify(board.refusal?.examples)}`)
  const later = judgeRead({ state: stored, listed: [], answered: new Set(), now: sinceThen, token: () => 'ffffffffffff' })
  check(later.kind === 'refuse' && !later.opened && later.state.token === 'a1b2c3d4e5f6', 'the refusal holds 30 days later, when every key has passed: nothing ages out')
  const accepted = judgeRead({ state: { ...stored!, answer: 'accept' }, listed: [], answered: new Set(), now: sinceThen, token: () => 'ffffffffffff' })
  check(accepted.kind === 'apply' && accepted.accepted?.token === 'a1b2c3d4e5f6', 'with the answer accept, the read is applied and the state ends')
}
