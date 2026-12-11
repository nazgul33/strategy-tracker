import { ungroupUsd, usdFeeOrNull, usdOrNull, type FillUpdatePayload, type ManualFillInput } from '../../api';
import { usdTextToCents } from '../../format';

/** The typed fields of the fill dialog, as text. */
export interface FillDialogFields {
  side: 'buy' | 'sell';
  bucket: string;
  shares: string;
  price: string;
  fee: string;
  filledOn: string;
}

/** A built request, or the catalog key of the first failed check. */
export type Built<T> = { ok: true; value: T } | { ok: false; errorKey: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const fail = (errorKey: string): { ok: false; errorKey: string } => ({ ok: false, errorKey });

const wholeShares = (shares: string) => Number.isInteger(Number(shares)) && Number(shares) > 0;

/** Client guards mirroring PUT /runs/:id/fills/:fillId (cents payloads). */
export function buildUpdatePayload({ shares, price, fee, filledOn }: FillDialogFields): Built<FillUpdatePayload> {
  const priceCents = usdTextToCents(ungroupUsd(price));
  if (priceCents === null) return fail('manualInvalidPrice');
  if (!wholeShares(shares)) return fail('manualInvalidQty');
  const feeCents = fee.trim() === '' ? null : usdTextToCents(fee);
  if (fee.trim() !== '' && feeCents === null) return fail('manualInvalidFee');
  if (!ISO_DATE.test(filledOn)) return fail('manualInvalidDate');
  return { ok: true, value: { qty: Number(shares), priceCents, feeCents, filledOn } };
}

/** Client-side guards mirroring the server's checks (same messages as the API docs). */
export function buildManualInput({ side, bucket, shares, price, fee, filledOn }: FillDialogFields): Built<ManualFillInput> {
  const priceUsd = usdOrNull(ungroupUsd(price));
  if (priceUsd === null) return fail('manualInvalidPrice');
  if (!wholeShares(shares)) return fail('manualInvalidQty');
  const feeUsd = usdFeeOrNull(fee);
  if (fee.trim() !== '' && feeUsd === null) return fail('manualInvalidFee');
  if (!ISO_DATE.test(filledOn)) return fail('manualInvalidDate');
  const bucketIdx = side === 'sell' && bucket !== '' ? Number(bucket) : undefined;
  return { ok: true, value: { side, shares: Number(shares), price: priceUsd, fee: feeUsd ?? undefined, filledOn, bucketIdx } };
}
