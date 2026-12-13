import type { ExtractResult, RawFill } from '@st/ingest'
import { promptVersion } from '@st/ingest'

import { readOfFill, withoutRow, type IntakeCall } from '../domain/capture-reads'
import type { CallOutcome, NewCaptureRead, NewVisionCall, PendingStrategy } from '../domain/vision-records-types'

const DETAIL_MAX = 200
const MODEL_MAX = 128

/** The detail the routing core gives a read that ran past the vision time limit. */
export const VISION_TIMEOUT_DETAIL = 'vision timed out'

/** How a read ended, for its record: a timeout is the `http` failure whose detail is the time limit's. */
export function callOutcome(extract: ExtractResult): CallOutcome {
  if (extract.ok) return 'ok'
  if (extract.reason === 'http' && extract.detail === VISION_TIMEOUT_DETAIL) return 'timeout'
  return extract.reason
}

/** What a screenshot's read is recorded as: the model in effect, the prompt's version, how it ended and how many fills it returned. */
export function readCall(
  req: { source: 'telegram' | 'web'; strategy: PendingStrategy | null; runId: number | null; imageHash: string },
  model: string, extract: ExtractResult | null, ms: number,
): NewVisionCall {
  return {
    source: req.source, purpose: 'read', strategy: req.strategy, runId: req.runId, model: model.slice(0, MODEL_MAX), promptVersion: promptVersion(),
    outcome: extract === null ? 'not-configured' : callOutcome(extract),
    detail: extract === null || extract.ok ? null : extract.detail.slice(0, DETAIL_MAX),
    fills: extract?.ok ? extract.fills.length : 0, invalid: extract?.refused ?? 0, ms, imageHash: req.imageHash,
  }
}

/** The reads of fills no capture received (another ticker than a pinned run's, a ticker with no run or two): they are written by the routing core. */
export function otherTickerReads(fills: readonly RawFill[], call: IntakeCall): NewCaptureRead[] {
  return fills.map((f) => withoutRow(readOfFill(f, call, null, 'other-ticker')))
}
