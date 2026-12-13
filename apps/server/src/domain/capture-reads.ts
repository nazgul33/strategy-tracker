import { centsFromUsd, parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import type { IntakeReads, NewCaptureRead, PendingStrategy, ReadCites, ReadDisposition, ReadDraft } from './vision-records-types'

/** The call an intake belongs to: its id and where in the model's answer a fill stood (0-based). */
export interface IntakeCall {
  id: number
  positionOf(fill: RawFill): number
  /** Called by an intake whose claim refused the screenshot as one the run has already taken in (a resend). */
  markResent?(): void
}

/** What the model read for one fill, as a record; the capture, disposition and links are the intake's. */
export function readOfFill(
  fill: RawFill, call: IntakeCall, captureId: number | null, disposition: ReadDisposition,
  extra: { cites?: ReadCites | null; correctionId?: number | null } = {},
): ReadDraft {
  return {
    visionCallId: call.id, captureId, position: call.positionOf(fill), side: fill.side, ticker: fill.ticker, shares: fill.shares, price: parseUsd(fill.price),
    fee: fill.fee == null ? null : centsFromUsd(parseUsd(fill.fee)), filledOn: fill.date ?? null, orderType: fill.orderType ?? null,
    orderPrice: fill.orderPrice == null ? null : parseUsd(fill.orderPrice), orderPriceRead: fill.orderPrice != null,
    orderedShares: fill.orderedShares ?? null, orderTime: fill.orderTime ?? null, disposition,
    correctionId: extra.correctionId ?? null, cites: extra.cites ?? null, setAsideUntil: null,
  }
}

/** A read that became no waiting row. */
export const withoutRow = (d: ReadDraft): NewCaptureRead => ({ ...d, pendingStrategy: null, pendingId: null })

/** The reads of an intake with the waiting rows' ids filled in, in the order the model returned them (so their ids ascend with `position`). */
export function linkReads(strategy: PendingStrategy, ids: readonly number[], reads: IntakeReads): NewCaptureRead[] {
  if (reads.ofRows.length !== ids.length) throw new Error(`${reads.ofRows.length} row reads for ${ids.length} rows`)
  return [...reads.ofRows.map((d, i): NewCaptureRead => ({ ...d, pendingStrategy: strategy, pendingId: ids[i]! })), ...reads.others].sort((a, b) => a.position - b.position)
}
