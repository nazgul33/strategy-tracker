import { pairGroup, type LineKind, type PairItem, type PairNote, type PairWhy } from '@st/core/pending-pairing'
import { sha256 } from './hash'
import type { BucketChoice } from './mr/pending-buckets'

export type ViewStrategy = 'mr' | 'vr' | 'ib'
export type Disabled = 'same' | 'after-today' | 'cycle-closed' | 'missing' | 'ticker-mismatch' | 'correction-stale' | 'correction-unpaired' | 'run-closed' | 'not-last' | 'no-fill-price'
export type HandOnly = 'marked' | 'undated' | 'not-judged' | 'crossed' | 'assumed-day-fill' | 'from-screenshot' | 'from-broker' | 'linked-elsewhere'
/** `explained`: the group's right side holds the fill the mark cites (decision 14), so the mark stays a note and does not make its row hand only. */
export type MarkTag = { t: 'mark'; price: bigint; kind: string | null; on: string | null; shares: number | null; orderPrice?: bigint; explained?: true }
export type ViewTag =
  | { t: 'ib-label'; label: string; planShares: number | null }
  | { t: 'books-as'; kind: string | null }
  | { t: 'grown'; from: number }
  | { t: 'matches-order' } | { t: 'merge-hint' } | { t: 'needs-bucket' }
  | MarkTag
  | { t: 'edited' }
  | { t: 'undated'; day: string; /** 0 for a row with no screenshot. */ shot: number; placed: boolean }
  | { t: 'ib-order'; side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed' | null; fillPrice: bigint | null }
  | { t: 'saved-kind'; kind: string }
  | { t: 'assumed'; outcome: 'filled' | 'not-filled' | 'uncertain' | 'not-placed'; type: 'loc' | 'moc' | 'limit'; kind: string; closeSays: 'at-close' | 'close-le-limit' | 'high-lt-limit' | null }

/** The pending route's bucket choice lists for an MR left row, as they are today; `held` and `mergeable` are 0-based bucket indexes with their prices as bigints. */
export interface MrPick { needsBucket: boolean; held: BucketChoice[]; mergeable: BucketChoice[]; empty: number[] }

export interface ViewSide {
  /** `L<rowId>` | `C<correctionId>` | `A<bookIndex>` | `R<fillId>` */
  key: string
  side: 'buy' | 'sell'
  filledOn: string
  orderPrice: bigint | null
  orderType: string | null
  shares: number
  orderedShares: number | null
  /** The fill price; null for an assumed order with no fill price. */
  price: bigint | null
  /** Cents; null = "auto". */
  fee: number | null
  shot: number | null
  badge: 'assumed' | null
  source: 'screenshot' | 'typed' | 'assumed' | 'broker' | null
  bucket: number | null
  captureId: number | null
  hasImage: boolean
  imageKept: boolean
  edited: boolean
  tags: ViewTag[]
  handOnly: HandOnly | null
  disabled: Disabled | null
  notAlone: 'not-last' | null
  /** MR left only. */
  pick?: MrPick
}

export interface ViewLine { kind: LineKind; left: ViewSide | null; right: ViewSide | null; note: PairNote | null }
export interface ReplacedOrder { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; filled: boolean }
export interface AssumedHead { close: bigint | null; high: bigint | null; flag: string | null; notCountedYet: boolean; nothing: { handOnly: HandOnly | null; byNew: boolean } }

export interface ViewGroup {
  /** `${day}:${side}`, or `${day}` for IB. */
  key: string
  runId: number
  day: string
  side: 'buy' | 'sell' | null
  version: string
  shots: { ordinal: number; captureId: number; rows: number }[]
  lines: ViewLine[]
  why: PairWhy[]
  /** VR: the day is before the current cycle's start. */
  beforeCycle: boolean
  /** IB assumed day with no screenshot rows. */
  assumed: AssumedHead | null
  replaced: ReplacedOrder[]
  unmatched: ReplacedOrder[]
}

export interface ViewAnswer { today: string; groups: ViewGroup[] }
/** `held`: the buckets that hold shares, of how many, and their shares; null when the run's state cannot be read. */
export interface MrViewRun {
  runId: number; name: string; ticker: string; status: string; costPpm: number; held: { buckets: number; total: number; shares: number } | null; groups: ViewGroup[]
}
export interface MrViewAnswer { today: string; runs: MrViewRun[] }
/** `apart`: right keys this left item never pairs with (the IB view's rule 4; MR and VR leave it out). */
export interface ViewItem { view: ViewSide; orderKey: string | null; link: string | null; apart?: readonly string[] }

/** A typed fill for the explanation of a mark (decision 14): typed by hand, with no order price. A fill a screenshot booked never explains a mark. */
export const isTypedFill = (f: ViewSide): boolean => f.source === 'typed' && f.orderPrice === null

export const groupKey = (day: string, side: 'buy' | 'sell' | null): string => (side === null ? day : `${day}:${side}`)

function normal(v: unknown): unknown {
  if (typeof v === 'bigint') return v.toString()
  if (Array.isArray(v)) return v.map((x) => normal(x) ?? null)
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v).sort()) {
      const n = normal((v as Record<string, unknown>)[k])
      if (n !== undefined) out[k] = n
    }
    return out
  }
  return v
}

/** Object keys sorted, bigints as decimal strings, `undefined` dropped (null in an array, as JSON writes it). */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(normal(v)) ?? 'null'
}

const MR_UNHASHED_TAGS = new Set<string>(['needs-bucket', 'matches-order', 'merge-hint'])

/** The image flags follow a screenshot shared by two days: keeping it on one day must not change another day's version, so no strategy hashes them. */
function hashedSide(side: ViewSide | null, strategy: ViewStrategy): ViewSide | null {
  if (side === null) return null
  const { hasImage: _hasImage, imageKept: _imageKept, captureId: _captureId, ...rest } = side
  if (strategy !== 'mr') return rest as ViewSide
  const { pick: _pick, ...noPick } = rest
  return { ...noPick, tags: side.tags.filter((t) => !MR_UNHASHED_TAGS.has(t.t)) } as ViewSide
}

/**
 * The version of a group: the first 16 hex characters of the SHA-256 of its canonical JSON, whole but for `version` and for every side's
 * `hasImage`, `imageKept` and `captureId` (a day's keep flag must not make another day stale). An MR group also leaves out the
 * bucket choices (`pick`, `needs-bucket`, `matches-order`, `merge-hint`): they follow the run's state, which an earlier day of the same press changes.
 */
export async function groupVersion(g: Omit<ViewGroup, 'version'>, strategy: ViewStrategy): Promise<string> {
  const { version: _version, ...rest } = g as ViewGroup
  const body = { ...rest, lines: rest.lines.map((l) => ({ ...l, left: hashedSide(l.left, strategy), right: hashedSide(l.right, strategy) })) }
  return (await sha256(new TextEncoder().encode(canonicalJson(body)))).slice(0, 16)
}

/**
 * Pairs one side's items and applies the shared greying and hand-only rules (D5, D13) in order: a `same` line greys both boxes; a left row
 * whose link found no line is hand only (`linked-elsewhere`); a left row with a mark on a `new` or `differs` line is hand only, unless every
 * mark of the row is explained (`explains`, decision 14: the right side holds the fill the mark cites; the tag then carries `explained` and
 * stays a note); a left row whose same-order pair crossed is hand only; a fill a screenshot booked is hand only on a `booked only` or `differs` line (decision 16); then
 * `finish` runs on each line.
 * An item with no price cannot be paired (an assumed order nothing prices): it stays a `new` line after the side's priced lines.
 */
export function linesOf(
  side: 'buy' | 'sell', left: readonly ViewItem[], right: readonly ViewItem[], finish?: (line: ViewLine) => void,
  explains?: (mark: MarkTag, right: readonly ViewSide[], row: ViewSide) => boolean,
): { lines: ViewLine[]; why: PairWhy[] } {
  const pairItem = (it: ViewItem): PairItem => ({
    key: it.view.key, price: it.view.price!, shares: it.view.shares, fee: it.view.fee, orderKey: it.orderKey, link: it.link, apart: it.apart,
  })
  const priced = (items: readonly ViewItem[]) => items.filter((i) => i.view.price !== null)
  const result = pairGroup(side, priced(left).map(pairItem), priced(right).map(pairItem))
  const leftBy = new Map(left.map((i) => [i.view.key, i.view]))
  const rightBy = new Map(right.map((i) => [i.view.key, i.view]))
  const lines: ViewLine[] = result.lines.map((l) => ({
    kind: l.kind,
    left: l.left === null ? null : { ...leftBy.get(l.left)! },
    right: l.right === null ? null : { ...rightBy.get(l.right)! },
    note: l.note,
  }))
  for (const i of left) if (i.view.price === null) lines.push({ kind: 'new', left: { ...i.view }, right: null, note: null })
  for (const i of right) if (i.view.price === null) lines.push({ kind: 'booked-only', left: null, right: { ...i.view }, note: null })

  const crossed = new Set(result.crossed)
  const elsewhere = new Set(result.elsewhere)
  const rightViews = right.map((i) => i.view)
  for (const line of lines) {
    if (line.kind === 'same') {
      for (const s of [line.left, line.right]) if (s !== null && s.disabled === null) s.disabled = 'same'
    }
    if (line.left !== null) {
      if (elsewhere.has(line.left.key) && line.left.handOnly === null && line.left.disabled === null) line.left.handOnly = 'linked-elsewhere'
      if (line.kind === 'new' || line.kind === 'differs') {
        if (explains !== undefined) {
          line.left.tags = line.left.tags.map((t) => (t.t === 'mark' && explains(t, rightViews, line.left!) ? { ...t, explained: true as const } : t))
        }
        if (line.left.handOnly === null && line.left.tags.some((t) => t.t === 'mark' && t.explained !== true)) line.left.handOnly = 'marked'
      }
      if (crossed.has(line.left.key)) line.left.handOnly = 'crossed'
    }
    if ((line.kind === 'booked-only' || line.kind === 'differs') && line.right !== null && line.right.source === 'screenshot' && line.right.handOnly === null) line.right.handOnly = 'from-screenshot'
    if ((line.kind === 'booked-only' || line.kind === 'differs') && line.right !== null && line.right.source === 'broker' && line.right.handOnly === null) line.right.handOnly = 'from-broker'
    finish?.(line)
  }
  return { lines, why: result.why }
}

/**
 * The day an undated row is shown on: the one day the dated rows of its screenshot carry; null when they carry two days or none.
 */
export function undatedDayOf(rows: readonly { captureId: number; dated: boolean; day: string }[]): (captureId: number) => string | null {
  const days = new Map<number, Set<string>>()
  for (const r of rows) {
    if (!r.dated) continue
    const set = days.get(r.captureId) ?? new Set<string>()
    set.add(r.day)
    days.set(r.captureId, set)
  }
  return (captureId) => {
    const set = days.get(captureId)
    return set !== undefined && set.size === 1 ? [...set][0]! : null
  }
}

/** The screenshot numbers of a group: 1, 2, ... by capture id ascending. */
export function shotOrdinals(captureIds: readonly number[]): Map<number, number> {
  return new Map([...new Set(captureIds)].sort((a, b) => a - b).map((id, n) => [id, n + 1]))
}
