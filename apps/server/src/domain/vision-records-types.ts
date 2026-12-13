import type { ISODate } from '@st/core'
import type { Tx } from '../db/db-type'

export type ReadDisposition = 'row' | 'duplicate' | 'copy' | 'conflict' | 'set-aside' | 'other-ticker' | 'invalid'
export type CallOutcome = 'ok' | 'empty' | 'unparseable' | 'incompatible' | 'http' | 'timeout' | 'not-configured'
export type PendingStrategy = 'mr' | 'ib' | 'vr'

/** The transaction a record is written in; the fakes take and ignore one. */
export type RecordTx = Tx

export interface NewVisionCall {
  source: 'telegram' | 'web'
  purpose: 'read' | 'mask'
  /** Known for every read: the picked strategy or the pinned or chosen run's; null for a mask call of a photo not yet routed. */
  strategy: PendingStrategy | null
  runId: number | null
  model: string
  /** The first 12 hex characters of the SHA-256 of the prompt text sent ('unknown' on a call moved from before calls were recorded). */
  promptVersion: string
  outcome: CallOutcome
  /** The one-line, key-masked failure detail. */
  detail: string | null
  fills: number
  /** Rows the model returned that validation refused (0 when left out); `fills` counts the valid ones. */
  invalid?: number
  ms: number
  imageHash: string
}
export type VisionCallRow = Omit<NewVisionCall, 'invalid'> & { id: number; calledAt: string; invalid: number }

/** What a `duplicate`, `conflict` or `set-aside` read was matched against: the kind of the entry (VR's mark kinds for VR), its id, day, shares, price and order price. */
export interface ReadCites {
  kind: string
  id: number | null
  day: ISODate | null
  shares: number | null
  price: bigint | null
  orderPrice: bigint | null
}

export interface NewCaptureRead {
  visionCallId: number
  /** The capture the fill was taken into; null for a fill no capture received. */
  captureId: number | null
  /** 0-based in the model's answer. */
  position: number
  side: 'buy' | 'sell'
  ticker: string
  shares: number
  price: bigint
  fee: number | null
  /** Null: no date was read. */
  filledOn: ISODate | null
  orderType: string | null
  orderPrice: bigint | null
  /** A price or a 0 was read: tells a market order's 0 from "not read". */
  orderPriceRead: boolean
  orderedShares: number | null
  orderTime: string | null
  disposition: ReadDisposition
  /** The waiting row the read became; the pair is unique. */
  pendingStrategy: PendingStrategy | null
  pendingId: number | null
  /** The MR correction a `conflict` read proposed. */
  correctionId: number | null
  cites: ReadCites | null
  setAsideUntil: ISODate | null
  /** A read rebuilt from a VR row's live columns; left out of the accuracy summary. */
  legacy?: boolean
}
/** A read before the waiting row it became is known: the intake hands these over and the repository links them to the new ids. */
export type ReadDraft = Omit<NewCaptureRead, 'pendingStrategy' | 'pendingId'>
/** The reads an intake writes in its rows' transaction: `ofRows[i]` is the read of the i-th row, `others` became no row. */
export interface IntakeReads { ofRows: ReadDraft[]; others: NewCaptureRead[] }
export type CaptureReadRow = Omit<NewCaptureRead, 'legacy'> & { id: number; legacy: boolean; sampleExpected: boolean; createdAt: string }
/** What a read can change after it was written. */
export type CaptureReadPatch = Partial<Pick<CaptureReadRow, 'captureId' | 'disposition' | 'pendingStrategy' | 'pendingId' | 'correctionId' | 'cites' | 'setAsideUntil' | 'sampleExpected'>>

/** What was booked (or proposed and applied) for a read. */
export interface FinalValues {
  side: 'buy' | 'sell'
  shares: number
  price: bigint
  filledOn: ISODate
  fee: number
  /** Null (or left out): no order price was booked with it. */
  orderPrice?: bigint | null
}

export interface NewVisionDecision {
  readId: number
  captureId: number | null
  runId: number
  outcome: 'confirmed' | 'rejected'
  /** Null for a reject. */
  final: FinalValues | null
  feeOverridden: boolean
}
export type VisionDecisionRow = Omit<NewVisionDecision, 'final'> & { id: number; decidedAt: string; final: (FinalValues & { orderPrice: bigint | null }) | null }

export interface VisionCallRepo {
  insert(c: NewVisionCall): Promise<number>
  insert(tx: RecordTx, c: NewVisionCall): Promise<number>
  /** One call by id, null when there is none. */
  get(id: number): Promise<VisionCallRow | null>
}

export interface CaptureReadRepo {
  /** The new ids in the order given; none for an empty list. A second read of one (strategy, pending id) pair throws. Without a transaction, the batch is one of its own. */
  insertMany(tx: RecordTx, reads: NewCaptureRead[]): Promise<number[]>
  insertMany(reads: NewCaptureRead[]): Promise<number[]>
  /** One read by id, null when there is none. */
  get(id: number): Promise<CaptureReadRow | null>
  /** The read of each waiting row (by pending id), when it has one. */
  forPending(strategy: PendingStrategy, ids: number[]): Promise<Map<number, CaptureReadRow>>
  /** Ascending id. */
  listForCaptures(ids: number[]): Promise<CaptureReadRow[]>
  /** Every read of one call (any capture, or none), ascending id. */
  listForCall(visionCallId: number): Promise<CaptureReadRow[]>
  /** The run's set-aside reads whose day has not passed (`setAsideUntil >= today`), of each capture only those of its newest call; ascending id. */
  listSetAside(runId: number, today: ISODate): Promise<CaptureReadRow[]>
  /** Whether `listSetAside` would list a read of this capture: a `set-aside` read of its newest call whose day has not passed. */
  hasListedSetAside(captureId: number, today: ISODate): Promise<boolean>
  /** The reads that cite this MR correction (several conflict reads can share one), ascending id. */
  forCorrection(correctionId: number): Promise<CaptureReadRow[]>
  update(tx: RecordTx, id: number, patch: CaptureReadPatch): Promise<void>
}

/** What a decision writes next to the row's flip: its record (null for a row with no read) and, for a requested keep, the capture whose image is kept. */
export interface DecisionRecord {
  decision: NewVisionDecision | null
  keepCaptureId: number | null
}

export interface VisionDecisionRepo {
  insert(tx: RecordTx, d: NewVisionDecision): Promise<number>
  /** The latest decision (highest id) of each read that has one. */
  latestForReads(ids: number[]): Promise<Map<number, VisionDecisionRow>>
}

/** What the routing core writes a read's records with. */
export interface CallRecordRepos { visionCallRepo: VisionCallRepo; captureReadRepo: CaptureReadRepo }
