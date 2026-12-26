import type { ISODate } from '@st/core'
import type { NewVisionDecision } from '../vision-records-types'

export type CorrectionStatus = 'open' | 'applied' | 'dismissed'

// A proposed price/fee fix for an already-booked fill. booked* fields are a
// snapshot of the fill at proposal time; proposedFee null = keep the booked fee; proposedShares null = keep the booked shares.
export interface CorrectionRow {
  id: number; runId: number; fillId: number; captureId: number | null
  side: 'buy' | 'sell'; ticker: string; bookedShares: number; bookedFilledOn: ISODate
  bookedPrice: bigint; bookedFee: number; proposedPrice: bigint; proposedFee: number | null; proposedShares: number | null
  status: CorrectionStatus; createdAt: string
}

export type NewCorrection = Omit<CorrectionRow, 'id' | 'status' | 'createdAt' | 'proposedShares'> & { proposedShares?: number | null }

export interface CorrectionRepo {
  insert(c: NewCorrection): Promise<number>
  get(id: number): Promise<CorrectionRow | null>
  listOpen(): Promise<CorrectionRow[]>
  /** False, nothing written, unless it was 'open'. The decisions of the reads that cite it are written in the same transaction. */
  decide(id: number, status: 'applied' | 'dismissed', decisions?: NewVisionDecision[]): Promise<boolean>
  listBlocking(fillId: number, proposedPrice: bigint): Promise<CorrectionRow[]> // open or dismissed only, by id
  hasOpenForCapture(captureId: number): Promise<boolean>
}

// The booked-fill fields a snapshot covers; FillRow satisfies it structurally.
export interface SnapshotFill {
  side: 'buy' | 'sell'; ticker: string; shares: number; price: bigint; fee: number; filledOn: ISODate
}

// A correction is stale when its target fill is gone or no longer matches the
// snapshot taken when it was proposed (hand edit, delete, or a sibling applied).
export function isCorrectionStale(c: CorrectionRow, fill: SnapshotFill | undefined): boolean {
  return !fill
    || fill.side !== c.side
    || fill.ticker !== c.ticker
    || fill.shares !== c.bookedShares
    || fill.filledOn !== c.bookedFilledOn
    || fill.price !== c.bookedPrice
    || fill.fee !== c.bookedFee
}
