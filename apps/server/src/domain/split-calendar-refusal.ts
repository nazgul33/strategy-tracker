/** The settings key that holds the split calendar's refusal state (a JSON text); absent or '' for none. */
export const SPLIT_CALENDAR_REFUSAL = 'splitCalendarRefusal'

/**
 * With at least this many upcoming entries listed by the last answers, an answer that lacks more than half of them is not believed:
 * a list that dropped most of its rows at once is a list that failed, not one that postponed them all. Fewer entries are read as they are.
 */
export const MASS_MISS_FROM = 10

/** One refusal at most: the keys (`TICKER|YYYY-MM-DD`) the first refused read lacked, the question's token, the newest counts and the owner's answer. */
export interface RefusalState {
  token: string
  since: string
  keys: string[]
  listed: number
  missing: number
  askedAt: string | null
  answer: null | 'keep' | 'accept'
  answeredAt: string | null
}

export type ReadJudgement =
  | { kind: 'apply'; ended: RefusalState | null; accepted: RefusalState | null }
  | { kind: 'refuse'; state: RefusalState; opened: boolean; lacking: number; listed: number }

const unreadable = new Set<string>()

const textOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const countOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/**
 * The stored state; null for no key and for ''. A text that does not parse, or lacks its token, its start time or its keys, is logged
 * (`[split-calendar] the refusal state cannot be read; taken as none:`) once per distinct text per process and is null.
 */
export function readRefusal(settings: Record<string, string>): RefusalState | null {
  const raw = settings[SPLIT_CALENDAR_REFUSAL]
  if (raw === undefined || raw === '') return null
  try {
    const v: unknown = JSON.parse(raw)
    if (typeof v === 'object' && v !== null) {
      const o = v as Record<string, unknown>
      if (typeof o.token === 'string' && typeof o.since === 'string' && !Number.isNaN(Date.parse(o.since)) && Array.isArray(o.keys) && o.keys.every((k) => typeof k === 'string')) {
        return {
          token: o.token, since: o.since, keys: o.keys as string[], listed: countOf(o.listed), missing: countOf(o.missing),
          askedAt: textOrNull(o.askedAt), answer: o.answer === 'keep' || o.answer === 'accept' ? o.answer : null, answeredAt: textOrNull(o.answeredAt),
        }
      }
    }
  } catch { /* logged below */ }
  if (!unreadable.has(raw)) {
    unreadable.add(raw)
    console.error('[split-calendar] the refusal state cannot be read; taken as none:', raw.slice(0, 200))
  }
  return null
}

const keyOf = (k: { ticker: string; effectiveOn: string }): string => `${k.ticker}|${k.effectiveOn}`

/**
 * What one read does with its answer, the first step that holds of these four: the state's answer is `accept` (the read is applied in full,
 * `accepted`); a state holds a key the answer lacks (refused: the same token, `missing` refreshed, nothing asked again); a state has
 * every key answered (it `ended`, which an applied read tells; a refusal that follows replaces it with the new state and sends the new question only) and the read goes on as step 4; with no state, `MASS_MISS_FROM` or more listed upcoming keys of which
 * the answer lacks more than half (refused: a new state of the lacking keys, sorted, with a new token) or else the read is applied.
 * Pure: the clock and the token come in.
 */
export function judgeRead(i: {
  state: RefusalState | null
  listed: readonly { ticker: string; effectiveOn: string }[]
  answered: ReadonlySet<string>
  now: Date
  token: () => string
}): ReadJudgement {
  const { state, listed, answered } = i
  if (state?.answer === 'accept') return { kind: 'apply', ended: null, accepted: state }
  const lacking = listed.map(keyOf).filter((k) => !answered.has(k))
  let ended: RefusalState | null = null
  if (state !== null) {
    const missing = state.keys.filter((k) => !answered.has(k)).length
    if (missing > 0) return { kind: 'refuse', state: { ...state, missing }, opened: false, lacking: lacking.length, listed: listed.length }
    ended = state
  }
  if (listed.length >= MASS_MISS_FROM && lacking.length * 2 > listed.length) {
    const fresh: RefusalState = {
      token: i.token(), since: i.now.toISOString(), keys: [...lacking].sort(), listed: listed.length, missing: lacking.length,
      askedAt: null, answer: null, answeredAt: null,
    }
    return { kind: 'refuse', state: fresh, opened: true, lacking: lacking.length, listed: listed.length }
  }
  return { kind: 'apply', ended, accepted: null }
}

/** Up to five keys as `{ ticker, effectiveOn }`: the tracked tickers first, then by day, then by ticker. */
export function examplesFrom(keys: readonly string[], tracked: readonly string[]): { ticker: string; effectiveOn: string }[] {
  const mine = new Set(tracked)
  return keys
    .map((k) => {
      const [ticker = '', effectiveOn = ''] = k.split('|')
      return { ticker, effectiveOn }
    })
    .sort((a, b) => Number(mine.has(b.ticker)) - Number(mine.has(a.ticker)) || (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0) || (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0))
    .slice(0, 5)
}
