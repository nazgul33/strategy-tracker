import type { VisionReviewEntryDto, VisionReviewFillDto, VisionSummaryDto } from '../api.types';

export const READ = { side: 'buy', shares: 10, price: '1234500', filledOn: '2026-11-10', fee: 100 };

// Vision read the price as $123.45 and missed the fee; the operator corrected the price to
// $125.50 and left the fee alone, so the $1.00 booked is the one the system derived.
export const EDITED: VisionReviewFillDto = {
  id: 11,
  outcome: 'confirmed',
  edited: true,
  feeOverridden: false,
  detected: { ...READ, fee: null },
  final: { ...READ, price: '1255000', fee: 100 },
};
export const UNEDITED: VisionReviewFillDto = {
  id: 12,
  outcome: 'confirmed',
  edited: false,
  feeOverridden: false,
  detected: READ,
  final: READ,
};
export const REJECTED: VisionReviewFillDto = {
  id: 13,
  outcome: 'rejected',
  edited: false,
  feeOverridden: false,
  detected: READ,
  final: null,
};
// The common case: vision read no fee, nothing was edited, the booked fee is the derived one.
export const FEELESS: VisionReviewFillDto = {
  id: 14,
  outcome: 'confirmed',
  edited: false,
  feeOverridden: false,
  detected: { ...READ, fee: null },
  final: READ,
};
// Vision read no fee and the operator typed one.
export const TYPED_FEE: VisionReviewFillDto = {
  id: 15,
  outcome: 'confirmed',
  edited: true,
  feeOverridden: true,
  detected: { ...READ, fee: null },
  final: { ...READ, fee: 250 },
};

export function entry(captureId: number, fills: VisionReviewFillDto[], ticker = 'AAPL'): VisionReviewEntryDto {
  return {
    captureId, runId: 7, ticker, createdAt: '2026-11-10 14:30:00', mime: 'image/png', byteLen: 20480, fills,
    model: 'm-1', promptVersion: 'aaaaaaaaaaaa', masked: false, sampleMarked: false,
  };
}

const NO_READ = { side: null, shares: null, price: null, filledOn: null, fee: null };

// An IB fill that arrived with no date and was confirmed as it stands: the booked date is the
// day the intake gave it.
export const UNDATED: VisionReviewFillDto = {
  id: 16,
  outcome: 'confirmed',
  edited: false,
  feeOverridden: false,
  detected: { ...READ, filledOn: null },
  final: READ,
};
// The same fill after the owner changed its price.
export const UNDATED_EDITED: VisionReviewFillDto = {
  id: 17,
  outcome: 'confirmed',
  edited: true,
  feeOverridden: false,
  detected: { ...READ, filledOn: null },
  final: { ...READ, price: '1255000' },
};
// A fill decided from a row written before the read values were remembered: nothing is known
// of what was read.
export const LEGACY: VisionReviewFillDto = {
  id: 18,
  outcome: 'confirmed',
  edited: false,
  feeOverridden: false,
  detected: NO_READ,
  final: READ,
};
export const LEGACY_REJECTED: VisionReviewFillDto = {
  id: 19,
  outcome: 'rejected',
  edited: false,
  feeOverridden: false,
  detected: NO_READ,
  final: null,
};

/** A summary with nothing counted; a test overrides what it looks at. */
export function summary(over: Partial<VisionSummaryDto> = {}): VisionSummaryDto {
  return {
    calls: 0, failed: { empty: 0, unparseable: 0, incompatible: 0, http: 0, timeout: 0 }, notConfigured: 0, fills: 0, invalid: 0, rows: 0, bookedAsRead: 0, bookedEdited: 0,
    editedBy: { side: 0, shares: 0, price: 0, date: 0, fee: 0, orderPrice: 0 }, rejected: 0, conflicts: { applied: 0, dismissed: 0 }, setAside: 0, duplicates: 0,
    reads: 0, dateNotRead: 0, feeNotRead: 0, open: 0, mask: { calls: 0, failed: 0 }, byVersion: [], ...over,
  };
}

/** What the page's summary request gets in a test of something else: an empty summary. It goes before the list route, which would match the summary's address too. */
export const SUMMARY_ROUTE = { url: '/api/vision-reviews/summary', json: summary() };
