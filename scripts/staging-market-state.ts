/**
 * The steps of the staging fake market: the commands the control API takes, how each one edits the market's state, the plain-text
 * status, and where the state is kept. Pure apart from the file store.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isTradingDay, type ISODate } from '../packages/calendar/src/index'
import { emptyState, isFakeTicker, tickerState, type FakeSplit, type Listing, type MarketState, type TickerState } from './staging-market-model'

export type Command =
  | { cmd: 'quiet' | 'normal'; ticker: string; on: ISODate }
  | { cmd: 'jump'; ticker: string; on: ISODate; numerator: number; denominator: number }
  | { cmd: 'report'; ticker: string; on: ISODate; numerator?: number; denominator?: number }
  | { cmd: 'drift'; ticker: string; factor: number }
  | { cmd: 'list'; ticker: string; on: ISODate; numerator: number; denominator: number }
  | { cmd: 'unlist'; ticker: string; on: ISODate }
  | { cmd: 'reset' }

export class CommandError extends Error {}

const COMMANDS = ['quiet', 'normal', 'jump', 'report', 'drift', 'list', 'unlist', 'reset']
const MAX_PART = 1000

export function isRealDate(text: unknown): text is ISODate {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  return new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text
}

function parseRatio(text: unknown): { numerator: number; denominator: number } {
  const m = typeof text === 'string' ? /^(\d+):(\d+)$/.exec(text.trim()) : null
  if (!m) throw new CommandError('the ratio must be two whole numbers like 2:1')
  return { numerator: Number(m[1]), denominator: Number(m[2]) }
}

export function parseCommand(body: unknown, today: ISODate): Command {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  const cmd = b.cmd
  if (typeof cmd !== 'string' || !COMMANDS.includes(cmd)) throw new CommandError(`unknown command; use one of ${COMMANDS.join(', ')}`)
  if (cmd === 'reset') return { cmd: 'reset' }
  if (typeof b.ticker !== 'string' || b.ticker.trim() === '') throw new CommandError(`${cmd} needs a ticker`)
  const ticker = b.ticker.trim().toUpperCase()
  const on = b.on === undefined || b.on === null ? today : b.on
  if (!isRealDate(on)) throw new CommandError(`${String(on)} is not a date; write it as YYYY-MM-DD`)
  const hasRatio = b.ratio !== undefined && b.ratio !== null
  switch (cmd) {
    case 'quiet':
    case 'normal':
    case 'unlist':
      return { cmd, ticker, on }
    case 'jump':
    case 'list':
      if (!hasRatio) throw new CommandError(`${cmd} needs the ratio, for example ${cmd} STGA 2:1`)
      return { cmd, ticker, on, ...parseRatio(b.ratio) }
    case 'report':
      return hasRatio ? { cmd, ticker, on, ...parseRatio(b.ratio) } : { cmd, ticker, on }
    default: {
      const factor = typeof b.factor === 'string' && b.factor.trim() !== '' ? Number(b.factor) : b.factor
      if (typeof factor !== 'number' || !Number.isFinite(factor)) throw new CommandError('the factor must be a number, for example drift STGA 1.05')
      return { cmd: 'drift', ticker, factor }
    }
  }
}

function checkRatio(numerator: number, denominator: number): void {
  const inRange = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_PART
  if (!inRange(numerator) || !inRange(denominator)) throw new CommandError(`the ratio parts must be whole numbers from 1 to ${MAX_PART}`)
  if (numerator === denominator) throw new CommandError('the ratio parts must differ: a split of n:n changes nothing')
}

const byDay = <T extends { on: ISODate }>(items: T[]): T[] => [...items].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))

export function applyCommand(state: MarketState, c: Command): MarketState {
  if (c.cmd === 'reset') return emptyState()
  const ticker = c.ticker.toUpperCase()
  if (!isFakeTicker(ticker)) throw new CommandError(`${ticker} is not a fake ticker; use STGA to STGG or STGP plus six digits or capitals`)
  if (c.cmd === 'drift') {
    if (!Number.isFinite(c.factor) || c.factor <= 0 || c.factor === 1) throw new CommandError('the factor must be above 0 and not 1')
  } else {
    if (!isRealDate(c.on)) throw new CommandError(`${String(c.on)} is not a date; write it as YYYY-MM-DD`)
    if (c.cmd !== 'list' && c.cmd !== 'unlist' && !isTradingDay(c.on)) throw new CommandError(`${c.on} is not a trading day`)
  }
  if (c.cmd === 'jump' || c.cmd === 'list') checkRatio(c.numerator, c.denominator)
  if (c.cmd === 'report' && c.numerator !== undefined) checkRatio(c.numerator, c.denominator!)

  const next = structuredClone(state)
  if (c.cmd === 'list' || c.cmd === 'unlist') {
    const others = next.listed.filter((l) => !(l.ticker === ticker && l.on === c.on))
    if (c.cmd === 'unlist') {
      if (others.length === next.listed.length) throw new CommandError(`${ticker} has no listing on ${c.on}`)
      next.listed = others
    } else {
      next.listed = [...others, { ticker, on: c.on, numerator: c.numerator, denominator: c.denominator }]
    }
    return next
  }

  const ts: TickerState = tickerState(next, ticker)
  next.tickers[ticker] = ts
  if (c.cmd === 'drift') {
    ts.drift *= c.factor
    return next
  }
  const dated = ts.splits.find((s) => s.on === c.on)
  const others = ts.splits.filter((s) => s.on !== c.on)
  if (dated?.reported && (c.cmd === 'jump' || (c.cmd === 'report' && c.numerator !== undefined && (c.numerator !== dated.numerator || c.denominator !== dated.denominator)))) {
    throw new CommandError(`${ticker} already has a reported ${dated.numerator}:${dated.denominator} split on ${c.on}; a reported split stays`)
  }
  if (c.cmd !== 'quiet') ts.quiet = ts.quiet.filter((d) => d !== c.on)
  if (c.cmd === 'quiet') {
    if (!ts.quiet.includes(c.on)) ts.quiet = [...ts.quiet, c.on].sort()
  } else if (c.cmd === 'jump') {
    ts.splits = byDay([...others, { on: c.on, numerator: c.numerator, denominator: c.denominator, reported: false }])
  } else if (c.cmd === 'report') {
    if (c.numerator === undefined && !dated) throw new CommandError(`no jump on ${c.on}: give the ratio, for example report ${ticker} 2:1`)
    const split: FakeSplit = c.numerator === undefined ? { ...dated!, reported: true } : { on: c.on, numerator: c.numerator, denominator: c.denominator!, reported: true }
    ts.splits = byDay([...others, split])
  } else if (dated && !dated.reported) {
    ts.splits = others
  }
  return next
}

export function statusText(state: MarketState, seen: ReadonlyMap<string, number>, today: ISODate): string {
  const lines = [`today ${today} (New York)`]
  const names = [...new Set([...Object.keys(state.tickers), ...seen.keys()])].sort()
  for (const name of names) {
    const ts = tickerState(state, name)
    const asked = seen.has(name) ? `last asked by the app at ${new Date(seen.get(name)!).toISOString()}` : 'never asked by the app'
    const splits = ts.splits.map((s) => `${s.on} ${s.numerator}:${s.denominator} ${s.reported ? 'reported' : 'jump only'}`)
    const parts = [
      `quiet: ${ts.quiet.join(', ') || 'none'}`,
      `splits: ${splits.join(', ') || 'none'}`,
      `drift ${ts.drift}`,
      asked,
    ]
    lines.push(`${name}  ${parts.join('; ')}`)
  }
  if (names.length === 0) lines.push('no tickers have steps and the app has asked for none')
  const listed = state.listed.map((l: Listing) => `${l.ticker} ${l.on} ${l.numerator}:${l.denominator}`)
  lines.push(`split list adds: ${listed.join(', ') || 'none'}`)
  return lines.join('\n')
}

export interface StateStore {
  load(): MarketState
  save(state: MarketState): void
}

/** A gitignored file at the repository root (from this script's own folder, not the working directory); the OS temp folder gets cleaned. */
export const DEFAULT_STATE_FILE = join(import.meta.dir, '..', '.staging-market-state.json')

/** The one line `serve` prints about its state file: loaded, or none found and starting empty. */
export const stateFileLine = (path: string, existed: boolean): string =>
  existed ? `loaded the state file ${path}` : `found no state file at ${path}; starting empty`

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function isSplit(v: unknown): boolean {
  return isObject(v) && isRealDate(v.on) && Number.isInteger(v.numerator) && Number.isInteger(v.denominator) && typeof v.reported === 'boolean'
}

function isTicker(v: unknown): boolean {
  return isObject(v) && Array.isArray(v.quiet) && v.quiet.every(isRealDate) && Array.isArray(v.splits) && v.splits.every(isSplit)
    && typeof v.drift === 'number' && Number.isFinite(v.drift) && v.drift > 0
}

function isListing(v: unknown): boolean {
  return isObject(v) && typeof v.ticker === 'string' && isRealDate(v.on) && Number.isInteger(v.numerator) && Number.isInteger(v.denominator)
}

function isMarketState(v: unknown): v is MarketState {
  return isObject(v) && isObject(v.tickers) && Object.values(v.tickers).every(isTicker) && Array.isArray(v.listed) && v.listed.every(isListing)
}

export function fileStore(path: string): StateStore {
  return {
    load() {
      if (!existsSync(path)) return emptyState()
      try {
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
        if (isMarketState(parsed)) return parsed
      } catch {
        // falls through to the damaged-file error
      }
      throw new Error(`the state file ${path} is damaged; move it away to start empty`)
    },
    save(state) {
      const tmp = `${path}.tmp`
      writeFileSync(tmp, JSON.stringify(state, null, 2))
      renameSync(tmp, path)
    },
  }
}

export function memoryStore(initial: MarketState = emptyState()): StateStore {
  let state = initial
  return { load: () => state, save: (next) => { state = next } }
}
