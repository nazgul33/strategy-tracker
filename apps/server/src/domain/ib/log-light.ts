import type { IbDayKind } from '@st/strategies/infinite-buying'
import type { IbLoggedRefSource, IbLogLight } from './repo-types'

// Keyed by the type, so that a new kind or source fails the typecheck until it is listed here.
const DAY_KINDS: Record<IbDayKind, true> = { 'first-buy': true, 'first-half': true, 'second-half': true, reverse: true, held: true, 'cycle-ended': true }
const REF_SOURCES: Record<IbLoggedRefSource, true> = { premarket: true, regular: true, 'last-close': true, 'provisional-close': true }
const isKind = (v: string): v is IbDayKind => Object.hasOwn(DAY_KINDS, v)
export const isLoggedRefSource = (v: string): v is IbLoggedRefSource => Object.hasOwn(REF_SOURCES, v)

/** What the database hands over for a state's fields: a string or an integer where the state held that type, else null. */
export interface IbLogLightRaw {
  kind: string | null; reverseDay: string | number | null; t: string | null
  refPrice: string | null; refSource: string | null; lastClose: string | null
}

/** The integer `cycleSeq` a stored state holds (what the database reads in SQL); null for any other value, a state without one and a state that is not JSON. */
export function loggedSeq(stateJson: string): number | null {
  try {
    const seq = (JSON.parse(stateJson) as { cycleSeq?: unknown } | null)?.cycleSeq
    return typeof seq === 'number' && Number.isInteger(seq) ? seq : null
  } catch {
    return null
  }
}

/** A price as a stored state writes it: the decimal string of bigint myriadths; null for any other text. */
export const loggedPrice = (v: string | null): bigint | null => (v !== null && /^\d+$/.test(v) ? BigInt(v) : null)

export function lightFields(raw: IbLogLightRaw): Pick<IbLogLight, 'stateKind' | 'reverseDay' | 't' | 'refPrice' | 'refSource' | 'lastClose'> {
  return {
    stateKind: raw.kind !== null && isKind(raw.kind) ? raw.kind : null,
    reverseDay: raw.reverseDay === null ? null : Number(raw.reverseDay),
    t: raw.t,
    refPrice: loggedPrice(raw.refPrice),
    refSource: raw.refSource !== null && isLoggedRefSource(raw.refSource) ? raw.refSource : null,
    lastClose: loggedPrice(raw.lastClose),
  }
}
