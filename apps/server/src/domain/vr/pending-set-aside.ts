import { DomainError, type ISODate } from '@st/core'
import { utcStampDate } from '../../db/utc-stamp'
import { todayEt } from '../ny-time'
import type { CaptureReadRepo, CaptureReadRow, ReadCites, VisionCallRepo } from '../vision-records-types'
import { withRunLock } from '../run-lock'
import { VrNotFoundError } from './booking'
import { knownOrderPrice, type VrMark, type VrMarkKind } from './capture-match'
import { requireOpenVrRunNow } from './closed'
import { markColumns } from './pending-dups'
import type { NewVrPending, VrRepos, VrRunRow } from './repo-types'

export interface VrSetAsideDeps {
  repos: Pick<VrRepos, 'vrRunRepo' | 'vrPendingRepo'> & {
    captureReadRepo: Pick<CaptureReadRepo, 'get' | 'listSetAside'>
    visionCallRepo: Pick<VisionCallRepo, 'get'>
    captureImageRepo: { existingIds(ids: number[]): Promise<Set<number>> }
  }
  today: ISODate
}

/** What a set-aside read was matched against, as the list words it with VR's mark kinds. */
export interface VrSetAsideMatch { kind: VrMarkKind; day: ISODate | null; shares: number | null; price: bigint | null; orderPrice: bigint | null }

/** A set-aside read as the Pending tab's "Set aside" list shows it: the values the screenshot read, what they were taken as the same as, and until when. */
export interface VrSetAsideView {
  readId: number; captureId: number
  side: 'buy' | 'sell'; shares: number; price: bigint; fee: number | null
  /** Null: no date was read (a row brought back takes the day of its read: the New York day of its call). */
  filledOn: ISODate | null
  /** Null when the view showed none or showed 0. */
  orderPrice: bigint | null
  setAsideUntil: ISODate
  hasImage: boolean
  matched: VrSetAsideMatch | null
}

const MARK_KINDS: readonly string[] = ['booked', 'waiting', 'rejected', 'twin', 'near-day', 'impossible']

const matchOf = (c: ReadCites | null): VrSetAsideMatch | null =>
  c === null || !MARK_KINDS.includes(c.kind) ? null : { kind: c.kind as VrMarkKind, day: c.day, shares: c.shares, price: c.price, orderPrice: c.orderPrice }

/** The run's set-aside reads whose day has not passed, of each screenshot only those of its newest read, oldest first. */
export async function listSetAside(run: VrRunRow, deps: VrSetAsideDeps): Promise<VrSetAsideView[]> {
  const reads = await deps.repos.captureReadRepo.listSetAside(run.id, deps.today)
  const withImage = await deps.repos.captureImageRepo.existingIds([...new Set(reads.map((r) => r.captureId!))])
  return reads.map((r) => ({
    readId: r.id, captureId: r.captureId!, side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, orderPrice: knownOrderPrice(r.orderPrice),
    setAsideUntil: r.setAsideUntil!, hasImage: withImage.has(r.captureId!), matched: matchOf(r.cites),
  }))
}

/** The mark a brought-back row carries: a possible duplicate of the entry the read was taken as the same as. */
function markOfCites(c: ReadCites | null): VrMark | null {
  const m = matchOf(c)
  if (m === null || m.price === null || m.day === null || m.shares === null) return null
  return { kind: m.kind, price: m.price, on: m.day, shares: m.shares, orderPrice: m.orderPrice }
}

/** The waiting row of a set-aside read: its values as read, dated as read (`readDay`, marked as not read, when there was none), marked as a possible duplicate. */
function rowOfRead(run: VrRunRow, read: CaptureReadRow, readDay: ISODate): NewVrPending {
  return {
    runId: run.id, captureId: read.captureId!, side: read.side, shares: read.shares, price: read.price, fee: read.fee,
    filledOn: read.filledOn ?? readDay, dateRead: read.filledOn !== null, ...markColumns(markOfCites(read.cites)), orderPrice: knownOrderPrice(read.orderPrice),
    orderType: read.orderType, orderedShares: read.orderedShares, orderTime: read.orderTime,
  }
}

/**
 * Brings a set-aside read back: under the run lock, a waiting row made from the read (marked as a possible duplicate citing the entry it was matched
 * against) and the read turned into a `row` read of it, in one transaction. The capture's shown records stay, so the entry the read was taken as the same
 * as stays protected from Confirm all's replace. A closed run is `run-closed`, an unknown read `VrNotFoundError`, and a read that is not listed as set
 * aside for this run (brought back already, past its day, or of an older read of its screenshot, or of another run's) is `vr-not-set-aside`; the last is a deliberate answer for a read that exists, as the owner is the only user.
 */
export function bringBackSetAside(run: VrRunRow, readId: number, deps: VrSetAsideDeps): Promise<{ pendingId: number }> {
  return withRunLock(run.id, async () => {
    await requireOpenVrRunNow(deps.repos.vrRunRepo, run.id)
    if ((await deps.repos.captureReadRepo.get(readId)) === null) throw new VrNotFoundError()
    const read = (await deps.repos.captureReadRepo.listSetAside(run.id, deps.today)).find((r) => r.id === readId)
    if (read === undefined) throw new DomainError('vr-not-set-aside')
    // The day the screenshot was read (the New York date of its call), as the intake dated an undated row; today when the call is not found.
    const call = await deps.repos.visionCallRepo.get(read.visionCallId)
    const readDay = call === null ? deps.today : (todayEt(utcStampDate(call.calledAt)) as ISODate)
    return { pendingId: await deps.repos.vrPendingRepo.bringBack(rowOfRead(run, read, readDay), read.id) }
  })
}
