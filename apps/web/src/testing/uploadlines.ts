// The uploadlines suites' shared fixtures: the English lookup, a vision config, and builders for pending rows,
// conflicts and capture events.
import type { CaptureConflictDto, CaptureEventDto, CapturePendingRowDto, VisionInUseDto } from '../api';
import { lookup } from '../i18n/catalog';
import type { captureEventLines } from '../uploadlines';

export const t = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);

export const VISION: VisionInUseDto = { model: 'qwen2.5-vl', modelSource: 'settings', baseUrl: 'http://lm:1234/v1', baseUrlSource: 'env', keySource: 'none' };

export const row = (over: Partial<CapturePendingRowDto> = {}): CapturePendingRowDto => ({
  id: 1,
  runId: 7,
  captureId: 3,
  side: 'buy',
  ticker: 'NVDA',
  shares: 10,
  price: '131.20',
  fee: null,
  filledOn: '2026-11-23',
  detectedFilledOn: '2026-11-23',
  status: 'pending',
  needsBucket: false,
  dateAfterToday: false,
  mergeHint: false,
  ...over,
});

const base = { side: 'buy' as const, ticker: 'NVDA', shares: 5, extractedPrice: '130.00', extractedFee: null, filledOn: '2026-11-20' };
export const booked = (correction: Extract<CaptureConflictDto, { matchedKind: 'booked' }>['correction']): CaptureConflictDto => ({
  ...base,
  matchedKind: 'booked',
  bookedId: 12,
  bookedPrice: '131.00',
  correction,
});
export const pendingConflict: CaptureConflictDto = { ...base, matchedKind: 'pending', pendingId: 44, pendingPrice: '129.50' };

export const outcome = (o: Extract<CaptureEventDto, { type: 'outcome' }>['outcome']): CaptureEventDto => ({ type: 'outcome', runId: 7, ticker: 'NVDA', outcome: o });

export const view = (lines: ReturnType<typeof captureEventLines>) => lines.map(({ tone, depth, text, href }) => ({ tone, depth, text, href }));
