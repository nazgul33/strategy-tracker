import type { ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { matchVrCapture, vrEntryOf } from './capture-identity'
import { markOf, type VrMark } from './capture-match'
import { withoutConfirmed } from './pending-dups'
import type { VrPendingRow, VrRepos } from './repo-types'

function rawOf(r: VrPendingRow): RawFill {
  return {
    side: r.side, ticker: '', shares: r.shares, price: formatUsd(r.price), ...(r.dateRead ? { date: r.filledOn } : {}),
    ...(r.fee === null ? {} : { fee: formatUsd(BigInt(r.fee) * 100n) }),
    ...(r.orderPrice === null ? {} : { orderPrice: formatUsd(r.orderPrice) }),
    ...(r.orderType === null ? {} : { orderType: r.orderType }), ...(r.orderedShares === null ? {} : { orderedShares: r.orderedShares }),
    ...(r.orderTime === null ? {} : { orderTime: r.orderTime }),
  }
}

/**
 * The marks of an edited waiting row (`edited` holds its new values, `before` its day and side as they were) and of the waiting rows of its
 * capture on the day and side it has now or had (the pairs a twin or a copy can mark each other in): the intake matcher run for the capture's
 * waiting rows, in id order, against the entries as they stand (the booked fills its own capture's confirmed rows did not make, and the waiting
 * and rejected rows of other screenshots). So the twin pairing is worked out as at intake: the first row in canonical order leads and carries
 * none, the others cite it; of rows that are exact copies the first (by fee read, then id) is kept and the others are marked twins. A row the
 * matcher would drop cites the entry it equals. The map holds the edited row and those siblings; the caller stores what differs.
 */
export async function remarkVrRows(
  runId: number, edited: VrPendingRow, before: Pick<VrPendingRow, 'filledOn' | 'side'>, repos: Pick<VrRepos, 'vrFillRepo' | 'vrPendingRepo'>, today: ISODate,
): Promise<Map<number, VrMark | null>> {
  const [booked, rows] = await Promise.all([repos.vrFillRepo.listForRun(runId), repos.vrPendingRepo.listForRun(runId)])
  const own = rows.filter((r) => r.captureId === edited.captureId)
  const left = withoutConfirmed(booked, own.filter((r) => r.status === 'confirmed').sort((a, b) => a.id - b.id))
  const others = rows.filter((r) => r.captureId !== edited.captureId)
  const existing = [
    ...left.map(vrEntryOf('booked')),
    ...others.filter((r) => r.status === 'pending').map(vrEntryOf('waiting')),
    ...others.filter((r) => r.status === 'rejected').map(vrEntryOf('rejected')),
  ]
  const waiting = [...own.filter((r) => r.status === 'pending' && r.id !== edited.id), edited].sort((a, b) => a.id - b.id)
  const raws = new Map(waiting.map((r) => [r.id, rawOf(r)]))
  const m = matchVrCapture(existing, waiting.map((r) => raws.get(r.id)!), today)
  const out = new Map<number, VrMark | null>()
  for (const r of waiting) {
    const fill = raws.get(r.id)!
    const inGroup = r.id === edited.id || (r.side === edited.side && r.filledOn === edited.filledOn) || (r.side === before.side && r.filledOn === before.filledOn)
    if (!inGroup) continue
    const kept = m.rows.find((k) => k.fill === fill)
    const dropped = m.drops.find((d) => d.fill === fill)
    out.set(r.id, kept ? kept.mark : dropped ? markOf(dropped.entry) : { kind: 'twin', price: r.price, on: r.filledOn, shares: r.shares, orderPrice: r.orderPrice })
  }
  return out
}
