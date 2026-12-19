/**
 * What the staging rehearsal seed builds and the guards around it: pure functions and constants (staging-seed.ts runs them).
 */
import { addDays, nextTradingDay, prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { near } from '../apps/server/src/domain/split-calendar'
import { closeOn, tickerState, type MarketState } from './staging-market-model'

export class SeedRefusal extends Error {}

export const RUNS: readonly { ticker: string; label: string }[] = [
  { ticker: 'STGA', label: '1 jump after the orders' },
  { ticker: 'STGC', label: '2 jump before the orders' },
  { ticker: 'STGB', label: '3 listed split' },
  { ticker: 'STGE', label: '3b listed split, calendar wrong' },
]
export const LISTED_TICKER = 'STGB'
export const WATCH_TICKERS = ['STGD', 'STGF', 'STGG'] as const
export const NAME_PREFIX = 'Rehearsal '
export const POOL_CENTS = 1_000_000
export const TURN_DOLLARS = 250

const PRODUCTION_PORT = '8008'
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]']

export const runName = (morning: ISODate, label: string): string => `${NAME_PREFIX}${morning} #${label}`

/** `runName`, or the first of `<name> (2)`, `<name> (3)` ... that no name in `taken` has (run names are unique, closed runs included). */
export function freeRunName(morning: ISODate, label: string, taken: readonly string[]): string {
  const plain = runName(morning, label)
  if (!taken.includes(plain)) return plain
  let n = 2
  while (taken.includes(`${plain} (${n})`)) n++
  return `${plain} (${n})`
}

function checkLoopback(raw: string, what: string, needPort: boolean): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new SeedRefusal(`${what} ${raw} is not a URL`)
  }
  if (url.protocol !== 'http:') throw new SeedRefusal(`${what} ${raw} must start with http://`)
  if (!LOOPBACK.includes(url.hostname)) throw new SeedRefusal(`${what} ${raw} must be on this computer: 127.0.0.1, localhost or [::1]`)
  if (needPort && url.port === '') throw new SeedRefusal(`${what} ${raw} needs an explicit port`)
  if (url.port === PRODUCTION_PORT) throw new SeedRefusal(`${what} ${raw} is on port ${PRODUCTION_PORT}, which is production`)
  return url
}

export const checkStagingUrl = (raw: string): URL => checkLoopback(raw, 'the staging URL', true)
export const checkMarketUrl = (raw: string): URL => checkLoopback(raw, 'the market URL', false)

/** The value of the `APP_PASSWORD=` line, with one pair of surrounding quotes removed; null when there is none. */
export function readPassword(envText: string): string | null {
  for (const line of envText.split(/\r?\n/)) {
    const m = /^\s*APP_PASSWORD\s*=(.*)$/.exec(line)
    if (!m) continue
    const value = m[1]!.trim()
    const quoted = /^"(.*)"$/.exec(value) ?? /^'(.*)'$/.exec(value)
    return quoted ? quoted[1]! : value
  }
  return null
}

export interface RehearsalDays { today: ISODate; morning: ISODate; notSeenOn: ISODate; pricesFrom: ISODate; pricesTo: ISODate }

export function rehearsalDays(today: ISODate): RehearsalDays {
  let notSeenOn = today
  for (let i = 0; i < 5; i++) notSeenOn = prevTradingDay(notSeenOn)
  const pricesTo = prevTradingDay(today)
  return { today, morning: nextTradingDay(today), notSeenOn, pricesFrom: addDays(pricesTo, -60), pricesTo }
}

/**
 * The day of a reported split of the listed run's ticker that the app's calendar block would count as answering the listing on `morning`
 * (the rule of `near` in the server: within three trading days, either way), or null. A run seeded then is not blocked and would be held
 * by the price jump instead.
 */
export function listedRunLeftOut(state: MarketState, morning: ISODate): ISODate | null {
  return tickerState(state, LISTED_TICKER).splits.find((s) => s.reported && near(morning, s.on))?.on ?? null
}

/** The first trading day `s` from `today` on whose next trading day `listedRunLeftOut` no longer blocks. */
export function comesBackOn(state: MarketState, today: ISODate): ISODate {
  let s = today
  for (let i = 0; i < 40 && listedRunLeftOut(state, nextTradingDay(s)) !== null; i++) s = nextTradingDay(s)
  return s
}

export function marketSteps(d: RehearsalDays, opts: { withoutListed?: boolean } = {}): Record<string, unknown>[] {
  const ratio = '2:1'
  const steps: Record<string, unknown>[] = [
    { cmd: 'quiet', ticker: 'STGA', on: d.morning },
    { cmd: 'jump', ticker: 'STGC', ratio, on: d.morning },
    { cmd: 'jump', ticker: LISTED_TICKER, ratio, on: d.morning },
    { cmd: 'list', ticker: LISTED_TICKER, on: d.morning, ratio },
    { cmd: 'list', ticker: 'STGE', on: d.morning, ratio },
    { cmd: 'list', ticker: 'STGF', on: d.morning, ratio },
    { cmd: 'list', ticker: 'STGG', on: d.notSeenOn, ratio },
  ]
  return opts.withoutListed ? steps.filter((s) => s.ticker !== LISTED_TICKER) : steps
}

/** One turn's buy at the fake market's close of `today`. */
export function fillFor(ticker: string, state: MarketState, today: ISODate): { side: 'buy'; shares: number; price: string; filledOn: ISODate } {
  const close = closeOn(ticker, tickerState(state, ticker), today)
  return { side: 'buy', shares: Math.max(1, Math.floor(TURN_DOLLARS / Number(close.toFixed(2)))), price: close.toFixed(2), filledOn: today }
}

export interface SeedArgs { url: string; market: string; envFile: string; closeOnly: boolean }

export function parseSeedArgs(argv: string[]): SeedArgs {
  const args: SeedArgs = { url: 'http://127.0.0.1:8009', market: 'http://127.0.0.1:8790', envFile: '.env.staging', closeOnly: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--close-only') {
      args.closeOnly = true
      continue
    }
    const key = arg === '--url' ? 'url' : arg === '--market' ? 'market' : arg === '--env-file' ? 'envFile' : null
    if (key === null) throw new SeedRefusal(`unknown option ${arg}; the options are --url, --market, --env-file and --close-only`)
    const value = argv[++i]
    if (value === undefined) throw new SeedRefusal(`${arg} needs a value`)
    args[key] = value
  }
  return args
}
