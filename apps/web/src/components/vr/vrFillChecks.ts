// The client checks of a VR fill, shared by the fill dialog and the waiting-fill dialog so the two stay in step.
import type { VrFillInput, VrSide } from '../../api.vr.types';
import type { Translate } from '../../errortext';
import { ungroupUsd, usdFeeOrNull, usdOrNull, usdToCents } from '../../usd';
import { VR_MAX_CENTS } from './vrText';

const MAX_SHARES = 2_147_483_647;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface VrFillText {
  side: VrSide;
  shares: string;
  price: string;
  fee: string;
  filledOn: string;
  /** The order price field as typed; absent for a form without one (the waiting-row dialog). */
  orderPrice?: string;
}

/** The checked values (`fee` is undefined when the field is blank), or the worded message of the first failed check. */
export function vrFillChecks(t: Translate, f: VrFillText): { value: VrFillInput } | { error: string } {
  const price = usdOrNull(ungroupUsd(f.price));
  if (price === null) return { error: t('manualInvalidPrice') };
  const shares = Number(f.shares.trim());
  if (!/^\d+$/.test(f.shares.trim()) || shares <= 0) return { error: t('manualInvalidQty') };
  if (shares > MAX_SHARES) return { error: t('vr.invalidSharesLarge') };
  const fee = f.fee.trim() === '' ? undefined : usdFeeOrNull(ungroupUsd(f.fee));
  if (fee === null) return { error: t('manualInvalidFee') };
  if (fee !== undefined && (usdToCents(fee) ?? 0) > VR_MAX_CENTS) return { error: t('vr.feeTooLarge') };
  if (!ISO_DATE.test(f.filledOn)) return { error: t('manualInvalidDate') };
  const value: VrFillInput = { side: f.side, shares, price, fee, filledOn: f.filledOn };
  if (f.orderPrice !== undefined) {
    // The server's rule: blank and zero clear the order price, anything else is a positive USD amount of at most four decimals.
    const order = ungroupUsd(f.orderPrice);
    if (order !== '' && usdFeeOrNull(order) === null) return { error: t('vrErr.invalid-order-price') };
    value.orderPrice = order;
  }
  return { value };
}
