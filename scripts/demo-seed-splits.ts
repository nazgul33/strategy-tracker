/**
 * The runs and states of the demo seed that show the candle health and the split calendar (see demo-seed.ts): H, an IB run blocked by a listed
 * split; I, an early take-profit seen by a candle; and the states: DEMOX held for changed prices, DEMOY failing, a refused calendar read.
 * The provider is fake, so the candles, holds and outcomes are stored through the repositories, not fetched.
 */
import { addDays, type ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import type { IntradayBar } from '../packages/market-data/src/intraday'
import { addTradingDays } from '../apps/server/src/domain/split-calendar'
import { SPLIT_CALENDAR_REFUSAL, judgeRead, readRefusal, type RefusalState } from '../apps/server/src/domain/split-calendar-refusal'
import { etTime } from '../apps/server/src/wire/deps'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import {
  check, closeStory, createRun, find, firstBuy, mainOnly, openStory, playDay, price, sentOn, type Made, type Shared,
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

// ---- the checks of this module: twelve ------------------------------------------------------------------------------------------------
export async function verifySplits(s: Shared, made: Made[]): Promise<void> {
  const get = async (path: string): Promise<any> => {
    const res = await s.c.req('GET', path, undefined, s.c.token)
    if (res.status !== 200) throw new Error(`GET /api${path} -> ${res.status}`)
    return res.json()
  }
  const run = (label: string): Made => made.find((m) => m.label === label)!
  const [h, i] = [run('H'), run('I')]
  const board = await get('/split-calendar')
  const entry = (ticker: string): any => board.entries.find((e: any) => e.ticker === ticker)
  const dh = await get(`/ib/runs/${h.id}`)
  const early = (await get(`/ib/runs/${i.id}`)).plan.early[0]
  const status = ((await get('/price-bars/status')).tickers as any[])
  const row = (ticker: string): any => status.find((r) => r.ticker === ticker)
  const sinceThen = new Date(s.at.getTime() + 30 * 86_400_000)
  const stored = readRefusal(await s.repos.settingsRepo.getAll())

  check(entry('DEMOH')?.effectiveOn === s.today && entry('DEMOH').state === 'waiting', `DEMOH: the split calendar lists its entry of ${s.today} as waiting`)
  check((await ibRunLog(get, h.id)).filter((e) => e.tradeDate === s.today && e.kind === 'skipped').length === 1, `DEMOH: the day log holds one skipped row on ${s.today}`)
  check(dh.plan.blocked === 'split-expected' && dh.plan.orders.length === 0 && dh.plan.expectedSplit?.effectiveOn === s.today
    && dh.plan.expectedSplit.numerator === 1 && dh.plan.expectedSplit.denominator === 10, `DEMOH: the plan is blocked, split-expected, for 1 : 10 on ${s.today}: ${JSON.stringify(dh.plan.expectedSplit)}`)
  check(entry('DEMOA')?.effectiveOn === addTradingDays(s.today, 5) && entry('DEMOA').state === 'upcoming', `DEMOA: its entry of ${addTradingDays(s.today, 5)} is listed as upcoming`)
  check(early?.why === 'assumed' && early.seen.session === 'pre' && early.seen.at === nyInstant(s.today, '05:00').toISOString(),
    `DEMOI: the early take-profit is assumed, seen by the 05:00 pre-market candle: ${JSON.stringify(early?.seen)}`)
  check((row('DEMOI')?.state === 'backfilling' || row('DEMOI')?.state === 'ok') && row('DEMOI').count30m === 3, `DEMOI: the status route lists 3 candles, ${row('DEMOI')?.state}`)
  check(row('DEMOX')?.state === 'terms-changed' && row('DEMOX').hold?.factorPpm === 2_000_000, `DEMOX: terms-changed with the hold's figures: ${JSON.stringify(row('DEMOX')?.hold)}`)
  check(board.decisions.some((d: any) => d.kind === 'prices-changed' && d.ticker === 'DEMOX'), "DEMOX: the board's decisions hold prices-changed")
  check(row('DEMOY')?.state === 'failing' && row('DEMOY').why === 'request-failed', `DEMOY: failing, request-failed: ${row('DEMOY')?.state} ${row('DEMOY')?.why}`)
  check(board.refusal?.missing === 12 && board.refusal.examples.length === 5, `the board's refusal lacks 12 keys and shows 5 examples: ${JSON.stringify(board.refusal?.examples)}`)
  const later = judgeRead({ state: stored, listed: [], answered: new Set(), now: sinceThen, token: () => 'ffffffffffff' })
  check(later.kind === 'refuse' && !later.opened && later.state.token === 'a1b2c3d4e5f6', 'the refusal holds 30 days later, when every key has passed: nothing ages out')
  const accepted = judgeRead({ state: { ...stored!, answer: 'accept' }, listed: [], answered: new Set(), now: sinceThen, token: () => 'ffffffffffff' })
  check(accepted.kind === 'apply' && accepted.accepted?.token === 'a1b2c3d4e5f6', 'with the answer accept, the read is applied and the state ends')
}
