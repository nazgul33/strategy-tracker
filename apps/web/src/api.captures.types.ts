// Wire shapes of POST /api/captures (apps/server/src/wire/capture-route.ts).
// Prices and fees are the USD strings the server formats ('180.50'), not myriadths.
import type { IbPendingLabel } from './api.ib.pending.types';

export interface CapturePendingRowDto { id: number; runId: number; captureId: number | null; side: 'buy' | 'sell'; ticker: string; shares: number; price: string; fee: string | null; filledOn: string; detectedFilledOn: string | null; status: string; needsBucket: boolean; dateAfterToday: boolean; mergeHint: boolean }

interface CaptureConflictBaseDto { side: 'buy' | 'sell'; ticker: string; shares: number; extractedPrice: string; extractedFee: string | null; filledOn: string; /** Present when the read shows more shares than the cited row: that row's shares. */ grewFrom?: number; /** The order is booked in several fills (their count and total shares): flagged, no correction. */ several?: { count: number; shares: number } }

export type CaptureConflictDto =
  | (CaptureConflictBaseDto & { matchedKind: 'booked'; bookedId: number; bookedPrice: string; correction: { id: number; status: 'open' | 'dismissed' } | { id: null; status: 'fill-gone' | 'several' } | null })
  | (CaptureConflictBaseDto & { matchedKind: 'pending'; pendingId: number; pendingPrice: string });

export type CaptureOutcomeDto = 'duplicate' | 'rejected' | { pending?: CapturePendingRowDto[]; conflicts?: CaptureConflictDto[]; bookedEarlier?: true };

/** VR take-in (apps/server/src/domain/vr/capture.ts): 'duplicate' = this screenshot was already taken in for the run. */
/** A fill the heuristic passes dropped (USD strings), with the kind of entry it matched. */
export interface VrDroppedFillDto {
  side: 'buy' | 'sell';
  shares: number;
  price: string;
  date: string;
  orderPrice: string | null;
  kind: 'booked' | 'waiting' | 'rejected';
}

/** `dropped` counts every fill not added again; `droppedFills` names the heuristic ones and is absent when there are none; `setAside` counts the guess drops stored as listed set-aside reads (absent when none). */
export type VrCaptureOutcomeDto = 'duplicate' | { waiting: number; dropped: number; possibleDuplicates: number; droppedFills?: VrDroppedFillDto[]; setAside?: number };

/** IB take-in (apps/server/src/domain/ib/capture.ts): the VR counts plus how many of the waiting rows carry each label. */
export type IbCaptureOutcomeDto =
  | 'duplicate'
  | { waiting: number; dropped: number; possibleDuplicates: number; labels: Record<IbPendingLabel, number> };

export type VisionSourceDto = 'settings' | 'env';
export interface VisionInUseDto { model: string; modelSource: VisionSourceDto; baseUrl: string; baseUrlSource: VisionSourceDto; keySource: VisionSourceDto | 'none' }

/** The strategy a web upload is read for: mean reversion, Value Rebalancing or Infinite Buying. */
export type CaptureStrategyDto = 'mr' | 'vr' | 'ib';

/** What a web upload names: one run, or every active run of one strategy. Never both, never neither. */
export type UploadTarget = { runId: number } | { strategy: CaptureStrategyDto };

export type CaptureEventDto =
  | { type: 'bad-extract'; reason: 'http' | 'unparseable' | 'incompatible'; detail: string; vision: VisionInUseDto }
  | { type: 'bad-extract'; reason: 'empty'; detail: string }
  | { type: 'run-closed'; runId: number; ticker: string }
  | { type: 'not-checked' }
  | { type: 'pin-nomatch'; runId: number; ticker: string }
  | { type: 'pin-skipped'; runId: number; tickers: string[] }
  | { type: 'no-run'; ticker: string; strategy: CaptureStrategyDto }
  | { type: 'ambiguous'; ticker: string; strategy: CaptureStrategyDto }
  | { type: 'outcome'; runId: number; ticker: string; outcome: CaptureOutcomeDto }
  | { type: 'vr-outcome'; runId: number; ticker: string; outcome: VrCaptureOutcomeDto }
  | { type: 'ib-outcome'; runId: number; ticker: string; outcome: IbCaptureOutcomeDto };
