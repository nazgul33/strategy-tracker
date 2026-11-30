import type { ISODate } from '@st/core'
import type { RawFill } from '@st/ingest'
import { matchVrFills, type VrExisting, type VrMatch } from '../vr/capture-match'

export type IbExisting = VrExisting

/** VR's matching with one cell changed: in IB every limit-on-close order of a side fills at the same close and every ladder row is one share, so equal shares and price under different order prices is the normal case and is not marked. */
export function matchIbFills(existing: readonly IbExisting[], incoming: readonly RawFill[], today: ISODate): VrMatch {
  return matchVrFills(existing, incoming, today, { markOtherOrderSameFill: false })
}
