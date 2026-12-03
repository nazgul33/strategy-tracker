import type { IbDayKind } from '@st/strategies/infinite-buying'
import type { IbLogLight } from './repo-types'

const DAY_KINDS: readonly string[] = ['first-buy', 'first-half', 'second-half', 'reverse', 'held', 'cycle-ended'] satisfies IbDayKind[]
const REF_SOURCES: readonly string[] = ['premarket', 'last-close', 'provisional-close'] satisfies NonNullable<IbLogLight['refSource']>[]

/** What the database hands over for a state's fields: a string or an integer where the state held that type, else null. */
export interface IbLogLightRaw {
  kind: string | null; reverseDay: string | number | null; t: string | null
  refPrice: string | null; refSource: string | null; lastClose: string | null
}

const price = (v: string | null): bigint | null => (v !== null && /^\d+$/.test(v) ? BigInt(v) : null)

export function lightFields(raw: IbLogLightRaw): Pick<IbLogLight, 'stateKind' | 'reverseDay' | 't' | 'refPrice' | 'refSource' | 'lastClose'> {
  return {
    stateKind: raw.kind !== null && DAY_KINDS.includes(raw.kind) ? (raw.kind as IbDayKind) : null,
    reverseDay: raw.reverseDay === null ? null : Number(raw.reverseDay),
    t: raw.t,
    refPrice: price(raw.refPrice),
    refSource: raw.refSource !== null && REF_SOURCES.includes(raw.refSource) ? (raw.refSource as IbLogLight['refSource']) : null,
    lastClose: price(raw.lastClose),
  }
}

/** The same fields read from a state's text in JavaScript, by the rules the SQL applies (for a fake repository). */
export function lightRawOf(stateJson: string): IbLogLightRaw {
  let state: unknown
  try { state = JSON.parse(stateJson) } catch { state = null }
  const at = (o: unknown, k: string): unknown => (typeof o === 'object' && o !== null && !Array.isArray(o) ? (o as Record<string, unknown>)[k] : undefined)
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const ref = at(state, 'ref')
  const day = at(state, 'reverseDay')
  return {
    kind: str(at(state, 'kind')), reverseDay: typeof day === 'number' && Number.isInteger(day) ? day : null, t: str(at(state, 't')),
    refPrice: str(at(ref, 'price')), refSource: str(at(ref, 'source')), lastClose: str(at(state, 'lastClose')),
  }
}
