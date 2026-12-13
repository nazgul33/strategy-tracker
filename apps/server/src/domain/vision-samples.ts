import { formatUsd } from '@st/core'
import type { CaptureReadRow, VisionDecisionRow } from './vision-records-types'

/** A capture marked as a test sample, with the call that read it (null before calls were recorded). */
export interface MarkedCapture {
  captureId: number
  mime: string
  byteLen: number
  /** The top band or hand-drawn boxes were applied to the stored picture (`captures.masked`). */
  masked: boolean
  markedAt: string
  visionCallId: number | null
  calledAt: string | null
}

export interface VisionSampleRepo {
  /** The capture's call and whether it is marked; null when it has no stored image. */
  imageOf(captureId: number): Promise<{ visionCallId: number | null; marked: boolean } | null>
  /** One transaction: keeps the image, stamps the capture and sets `sample_expected` on exactly `chosen` among the `candidates` (the other candidates lose it). */
  mark(captureId: number, candidates: number[], chosen: number[]): Promise<void>
  /** Clears the stamp, and the chosen reads when no other capture of the call is still marked; false when it was not marked. The image stays. */
  unmark(captureId: number): Promise<boolean>
  /** Marked captures that still have an image, ascending id. */
  listMarked(): Promise<MarkedCapture[]>
  /**
   * One transaction over the capture's image row, locked: `mask` is given the stored image and returns the masked bytes, or an error that changes
   * nothing. The bytes replace the stored ones (the original is not kept), with the byte length and `captures.masked`, and so do the images of the
   * other captures of the same call (the copies of one screenshot) whose stored bytes and type are the same. `not-found` without an image.
   */
  maskImage<E extends string>(
    captureId: number,
    mask: (image: { mime: string; bytes: Buffer }) => Promise<{ bytes: Uint8Array } | { error: E }>,
  ): Promise<{ ok: true } | { error: E | 'not-found' }>
}

/** One expected fill of a sample, in the shape of `resources/trade_images/expected.json` (null: not asserted). */
export interface SampleFill {
  side: 'buy' | 'sell'
  ticker: string
  shares: number
  price: string
  date: string | null
  orderType: string | null
  orderPrice: string | null
  orderedShares: number | null
  orderTime: string | null
}

/**
 * What a ticked read expects: the booked values when the owner confirmed it (side, shares, price and, when a date was read, the date), else
 * the read as it stands. The order columns are always the read's; an order price counts only when one was read.
 */
export function sampleFill(read: CaptureReadRow, decision: VisionDecisionRow | undefined): SampleFill {
  const final = decision?.outcome === 'confirmed' ? decision.final : null
  return {
    side: final?.side ?? read.side,
    ticker: read.ticker,
    shares: final?.shares ?? read.shares,
    price: formatUsd(final?.price ?? read.price),
    date: read.filledOn === null ? null : final?.filledOn ?? read.filledOn,
    orderType: read.orderType,
    orderPrice: read.orderPriceRead && read.orderPrice !== null ? formatUsd(read.orderPrice) : null,
    orderedShares: read.orderedShares,
    orderTime: read.orderTime,
  }
}
