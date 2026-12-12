import { ungroupUsd, usdFeeOrNull, usdOrNull, usdToCents, type BucketIntent, type PendingFillDto, type PendingOverrides } from '../../api';
import type { useT } from '../../i18n';
import { pendingEdits, standingIssues, type RowValues } from '../../pendingvalues';

type T = ReturnType<typeof useT>;

// An action waiting on a prompt: first the default-fee popup (a blank fee on
// confirm), then the keep/discard prompt. `values` is what the row held when the
// button was pressed; the overrides, both prompts and the post all follow it.
export interface Decision {
  row: PendingFillDto;
  values: RowValues;
  action: 'confirm' | 'reject';
  overrides: PendingOverrides | undefined;
  stage: 'fee' | 'keep';
}

export function buildOverrides(
  t: T,
  r: PendingFillDto,
  v: RowValues,
  bucket: string,
  intent?: BucketIntent,
): PendingOverrides | undefined {
  const invalid = () => new Error(t('pendingInvalidOverride'));
  // A field vision missed stays unbooked until it is filled in: left blank it reads as
  // unedited, and the server would substitute its own value (the capture date for a date).
  if (standingIssues(r, v).some((f) => f !== 'ticker')) throw new Error(t('pendingNeedsOverride'));
  const body: PendingOverrides = {};
  for (const field of pendingEdits(r, v)) {
    if (field === 'side') {
      if (v.side !== 'buy' && v.side !== 'sell') throw invalid();
      body.side = v.side;
    } else if (field === 'shares') {
      // Digits only: Number() would read "1e1" as 10 and "0x10" as 16.
      const n = /^\d+$/.test(v.shares.trim()) ? Number(v.shares) : NaN;
      if (!Number.isInteger(n) || n <= 0) throw invalid();
      body.shares = n;
    } else if (field === 'price') {
      const price = usdOrNull(ungroupUsd(v.price));
      if (price === null) throw invalid();
      body.price = price;
    } else if (field === 'filledOn') {
      if (v.filledOn.trim() === '') throw invalid();
      body.filledOn = v.filledOn;
    } else if (v.fee.trim() === '') {
      body.feeCents = null;
    } else {
      const fee = usdFeeOrNull(v.fee);
      const cents = fee === null ? null : usdToCents(fee);
      if (cents === null) throw invalid();
      body.feeCents = cents;
    }
  }
  // Excludes an unset side (''), which has no bucket selector.
  if ((v.side === 'sell' || v.side === 'buy') && bucket !== '') body.bucketIdx = Number(bucket);
  // The intent is the reading the choice was made on; only a buy's choice has one.
  if (v.side === 'buy' && bucket !== '' && intent !== undefined) body.bucketIntent = intent;
  return Object.keys(body).length > 0 ? body : undefined;
}

// A vision misread is only plausible when there is a screenshot to keep, the
// row really was a vision reading (a legacy row has no snapshot to be wrong
// against), and the operator either corrected it or threw it out.
export const asksAboutImage = ({ row, values, action }: Decision) =>
  row.hasImage && row.detected !== null && (action === 'reject' || pendingEdits(row, values).length > 0);
