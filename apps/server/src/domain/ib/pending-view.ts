import type { ISODate } from '@st/core'
import { IB_MARKET_KINDS } from '@st/strategies/infinite-buying'
import {
  groupVersion, linesOf, shotOrdinals, undatedDayOf, type MarkTag, type ViewAnswer, type ViewGroup, type ViewItem, type ViewLine, type ViewSide, type ViewTag,
} from '../pending-view'
import { assumption } from './assumed'
import { latestEnded } from './entry'
import { cycleFillRows, type IbParts } from './load'
import { inEndedCycleOf, listIbPendingPlaced, type IbPendingDeps, type IbPendingView } from './pending-list'
import {
  assumedDayOf, assumedDaysOf, assumedHead, assumedItems, replacedOrders, unmatchedFilled, unpairedLines,
} from './pending-view-assumed'
import type { IbFillRow, IbRunRow } from './repo-types'
import { captureIdsOf } from '../capture-ids'
import { isBrokerRow } from '../pending-evidence'

export { assumedDayOf }

type Side = 'buy' | 'sell'
const SIDES: readonly Side[] = ['buy', 'sell']

/** `placed`: an undated row put on the one day its screenshot's dated rows carry; false for a row that stayed on its stored day. `market`: its read order price was 0. */
interface Placed { view: IbPendingView; day: ISODate; placed: boolean; market: boolean }

const orderKeyOf = (price: bigint | null): string | null => (price !== null && price > 0n ? price.toString() : null)
const MARKET = 'market'
const MARKET_KINDS: readonly string[] = IB_MARKET_KINDS

/**
 * `cycleClosedOn`: whether a day is in an ended cycle, read only for a row placed on another day than its stored one (D5 greys by the group's day).
 * `runClosedOn`: the close date of a closed run; a row whose group's day is after it is greyed `run-closed`.
 * `ib-order` and `saved-kind` carry the matched order and the saved kind, which the edit dialog and the row's notes show.
 */
function leftItem(p: Placed, ordinal: number | null, today: ISODate, cycleClosedOn: (day: ISODate) => boolean, runClosedOn: ISODate | null): ViewItem {
  const v = p.view
  const broker = isBrokerRow(v)
  const afterToday = p.placed ? p.day > today : v.dateAfterToday
  const cycleClosed = p.placed ? cycleClosedOn(p.day) : v.cycleClosed
  const planShares = v.label === 'differs' && v.order !== null && v.order.shares !== v.shares ? v.order.shares : null
  const tags: ViewTag[] = [{ t: 'ib-label', label: v.label, planShares }, { t: 'books-as', kind: v.bookKind }]
  if (v.grownFrom !== null) tags.push({ t: 'grown', from: v.grownFrom })
  if (v.dupPrice !== null) tags.push({ t: 'mark', price: v.dupPrice, kind: null, on: null, shares: null })
  if (v.edited) tags.push({ t: 'edited' })
  if (!v.dateRead) tags.push({ t: 'undated', day: p.day, shot: ordinal ?? 0, placed: p.placed })
  if (v.order !== null) tags.push({ t: 'ib-order', ...v.order })
  if (v.orderKind !== null) tags.push({ t: 'saved-kind', kind: v.orderKind })
  return {
    view: {
      key: `L${v.id}`, side: v.side, filledOn: v.filledOn, orderPrice: v.orderPrice, orderType: null, shares: v.shares, orderedShares: null, price: v.price,
      fee: v.fee, shot: broker ? null : ordinal, badge: null, source: broker ? 'broker' : 'screenshot', bucket: null, captureId: v.captureId, hasImage: v.hasImage, imageKept: v.imageKept,
      edited: v.edited, tags, handOnly: v.dateRead ? null : 'undated', notAlone: null,
      disabled: afterToday ? 'after-today' : runClosedOn !== null && p.day > runClosedOn ? 'run-closed' : cycleClosed ? 'cycle-closed' : null,
    },
    orderKey: p.market ? MARKET : orderKeyOf(v.orderPrice),
    link: null,
  }
}

const rightItem = (f: IbFillRow, closed: boolean, key: string | null): ViewItem => ({
  view: {
    key: `R${f.id}`, side: f.side, filledOn: f.filledOn, orderPrice: f.orderPrice, orderType: null, shares: f.shares, orderedShares: null, price: f.price,
    fee: f.fee, shot: null, badge: null, source: f.source === 'manual' ? 'typed' : f.source === 'capture' ? 'screenshot' : f.source === 'broker' ? 'broker' : 'assumed', bucket: null,
    captureId: null, hasImage: false, imageKept: false, edited: false, tags: [], handOnly: null, disabled: closed ? 'cycle-closed' : null, notAlone: null,
  },
  orderKey: key,
  link: null,
})

/** Decision 14's typed fill: one the owner typed, with source manual, no order price and no settle record (an "Edit and book" fill is not one). */
const ownerTyped = (f: IbFillRow, settled: ReadonlySet<number>): boolean => f.source === 'manual' && orderKeyOf(f.orderPrice) === null && !settled.has(f.id)

/** What two boxes are compared by: a waiting row or a fill, as stored or as the view shows it. */
type Look = Pick<ViewSide, 'side' | 'shares' | 'price' | 'fee'>
/** Rule 4: the same side, shares and price, and the same fee where the row read one. */
const looksAlike = (row: Look, f: Look): boolean =>
  row.side === f.side && row.shares === f.shares && row.price === f.price && (row.fee === null || row.fee === f.fee)

/**
 * Decision 14 narrowed by rule 4: a mark is explained by a typed fill (`typed`: its R keys) at the mark's price with the row's shares, when that fill does not look like the row.
 * (The shares are the decision's other narrowing: a day the owner booked as one total, with more shares than either row, keeps its rows hand only.)
 */
const explainsIbMark = (typed: ReadonlySet<string>) => (mark: MarkTag, fills: readonly ViewSide[], row: ViewSide): boolean =>
  fills.some((f) => typed.has(f.key) && f.price === mark.price && f.shares === row.shares && !looksAlike(row, f))

/** Whether a booked fill is in an ended cycle: a cycle that is not the latest, or the latest once it has ended. */
async function fillsClosedOf(run: IbRunRow, deps: IbPendingDeps, parts: IbParts): Promise<(f: IbFillRow) => boolean> {
  const latest = parts.cycles.at(-1)
  if (latest === undefined) return () => true
  const inLatest = new Set(cycleFillRows(parts, latest).map((f) => f.id))
  const ended = parts.fills.length > 0 && latestEnded(parts, await deps.repos.ibSettleRepo.latestForCycle(run.id, latest.id))
  return (f) => ended || !inLatest.has(f.id)
}

/**
 * The groups of the run's waiting rows and of the latest cycle's assumed days, oldest day first; `days` keeps only those days. A day with
 * waiting rows is a screenshot day: its rows on the left and every fill booked that day on the right, each side paired apart from the other
 * (buys, then sells), with the day's assumed orders, when it is an assumed day, listed as replaced. An assumed day with no waiting rows lists
 * its orders on the left, never paired with a booked fill: an assumed order is a plan, not a fill. `parts`: the caller's read (a write's `beginWrite`).
 */
export async function ibViewGroups(run: IbRunRow, deps: IbPendingDeps, parts: IbParts, days?: readonly string[]): Promise<ViewGroup[]> {
  return (await ibViewRead(run, deps, parts, days)).groups
}

/** `ibViewGroups`' build, answering the groups with the rows it read: `placed` is every waiting row of the run, whatever `days` keeps of the groups. */
export async function ibViewRead(
  run: IbRunRow, deps: IbPendingDeps, parts: IbParts, days?: readonly string[],
): Promise<{ groups: ViewGroup[]; placed: Awaited<ReturnType<typeof listIbPendingPlaced>> }> {
  const rows = await listIbPendingPlaced(run, deps, parts)
  const undated = undatedDayOf(rows.flatMap(({ view: v }) => (v.captureId === null ? [] : [{ captureId: v.captureId, dated: v.dateRead, day: v.filledOn }])))
  const byDay = new Map<ISODate, Placed[]>()
  for (const { view, market } of rows) {
    const shotDay = view.dateRead || view.captureId === null ? null : undated(view.captureId)
    const day = shotDay ?? view.filledOn
    byDay.set(day, [...(byDay.get(day) ?? []), { view, day, placed: shotDay !== null, market }])
  }
  const assumed = new Map(assumedDaysOf(parts).map((d) => [d.date, d]))
  const latest = parts.cycles.at(-1)
  const notCountedYet = latest === undefined ? null : assumption(parts, latest).notCountedYet
  const closedOf = await fillsClosedOf(run, deps, parts)
  const settled = await deps.repos.ibFillRepo.settleWrittenIds(run.id)
  // A fill of a market kind with no order price is a market order ("market matches market") when its day's newest sent orders hold a MOC order of
  // its side and kind (the kind is LOC on later reverse days); a typed one keeps no key, so it still pairs as a typed fill, and a fill booked from
  // a screenshot keeps none either, so a second identical MOC row is never paired with the fill its twin booked.
  const mocSent = new Set(parts.sent.flatMap((d) => (d.orders ?? []).filter((o) => o.type === 'moc').map((o) => `${d.tradeDate}:${o.side}:${o.kind}`)))
  const fillKey = (f: IbFillRow): string | null =>
    orderKeyOf(f.orderPrice) === null && f.orderKind !== null && MARKET_KINDS.includes(f.orderKind) && !ownerTyped(f, settled) && f.source !== 'capture'
      && mocSent.has(`${f.filledOn}:${f.side}:${f.orderKind}`) ? MARKET : orderKeyOf(f.orderPrice)
  const placedAny = [...byDay.values()].some((rs) => rs.some((p) => p.placed))
  const closedOn = placedAny ? await inEndedCycleOf(run, deps, parts) : () => false
  const wanted = [...new Set([...byDay.keys(), ...assumed.keys()])].filter((d) => days === undefined || days.includes(d)).sort()

  const groups: ViewGroup[] = []
  for (const day of wanted) {
    const mine = byDay.get(day) ?? []
    const assumedDay = assumed.get(day) ?? null
    const fills = parts.fills.filter((f) => f.filledOn === day)
    const explains = explainsIbMark(new Set(fills.filter((f) => ownerTyped(f, settled)).map((f) => `R${f.id}`)))
    const ordinals = shotOrdinals(captureIdsOf(mine.map((p) => p.view)))
    const lines: ViewLine[] = []
    const why: ViewGroup['why'] = []
    for (const side of SIDES) {
      const right = fills.filter((f) => f.side === side).map((f) => rightItem(f, closedOf(f), fillKey(f)))
      if (mine.length > 0) {
        const sideFills = fills.filter((f) => f.side === side)
        // Rule 4: a look-alike with an order price missing on either side is never paired, unless the owner typed the fill. X4: nor is a marked
        // row paired with a look-alike a screenshot booked, whatever the order prices: the second twin of an order is the owner's to tick.
        // A row held apart only by X4 is hand only marked even when an owner-typed fill explains its mark.
        const marked = (item: ViewItem): boolean => item.view.tags.some((t) => t.t === 'mark')
        const heldByX4 = new Set<string>()
        const apartOf = (item: ViewItem): string[] => sideFills
          .filter((f) => {
            // A broker row is never paired with a booked broker fill: the owner ticks each broker row by hand.
            if (item.view.source === 'broker' && f.source === 'broker') return true
            if (!looksAlike(item.view, f) || ownerTyped(f, settled)) return false
            if (item.orderKey === null || fillKey(f) === null) return true
            if (!marked(item) || f.source !== 'capture') return false
            heldByX4.add(item.view.key)
            return true
          })
          .map((f) => `R${f.id}`)
        const left = mine.filter((p) => p.view.side === side).map((p) => leftItem(p, p.view.captureId === null ? null : ordinals.get(p.view.captureId)!, deps.now.today, closedOn, run.status === 'closed' ? run.closedOn : null))
          .map((item) => ({ ...item, apart: apartOf(item) }))
        const finish = (line: ViewLine): void => {
          const l = line.left
          if (l !== null && heldByX4.has(l.key) && (line.kind === 'new' || line.kind === 'differs') && l.handOnly === null && l.disabled === null) l.handOnly = 'marked'
        }
        const paired = linesOf(side, left, right, finish, explains)
        lines.push(...paired.lines)
        why.push(...paired.why)
      } else {
        lines.push(...unpairedLines(side, assumedItems(assumedDay!).filter((i) => i.view.side === side), right))
      }
    }
    const shots = [...ordinals].map(([captureId, ordinal]) => ({ ordinal, captureId, rows: mine.filter((p) => p.view.captureId === captureId).length }))
    const body: Omit<ViewGroup, 'version'> = {
      key: day, runId: run.id, day, side: null, shots, lines, why, beforeCycle: false,
      assumed: mine.length === 0 ? assumedHead(assumedDay!, notCountedYet) : null,
      replaced: mine.length > 0 && assumedDay !== null ? replacedOrders(assumedDay) : [],
      unmatched: mine.length > 0 && assumedDay !== null ? unmatchedFilled(assumedDay, mine.map((p) => p.view)) : [],
    }
    groups.push({ ...body, version: await groupVersion(body, 'ib') })
  }
  return { groups, placed: rows }
}

export async function ibPendingView(run: IbRunRow, deps: IbPendingDeps, parts: IbParts): Promise<ViewAnswer> {
  return { today: deps.now.today, groups: await ibViewGroups(run, deps, parts) }
}
