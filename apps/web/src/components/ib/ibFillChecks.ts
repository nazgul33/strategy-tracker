// The client checks of an IB fill; they mirror the server's, so a refusal there is rare.
import type { IbFillInput, IbSide } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { ungroupUsd, usdFeeOrNull, usdOrNull } from '../../usd';

const MAX_SHARES = 2_147_483_647;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface IbFillText {
  side: IbSide;
  shares: string;
  price: string;
  fee: string;
  filledOn: string;
}

export type IbFillField = 'price' | 'shares' | 'fee' | 'filledOn';

/** The checked values (`fee` is undefined when the field is blank), or the worded message of the first failed check and its field. */
export function ibFillChecks(t: Translate, f: IbFillText): { value: IbFillInput } | { error: string; field: IbFillField } {
  const price = usdOrNull(ungroupUsd(f.price));
  if (price === null) return { error: t('manualInvalidPrice'), field: 'price' };
  const shares = Number(f.shares.trim());
  if (!/^\d+$/.test(f.shares.trim()) || shares <= 0) return { error: t('manualInvalidQty'), field: 'shares' };
  if (shares > MAX_SHARES) return { error: t('ib.invalidSharesLarge'), field: 'shares' };
  const fee = f.fee.trim() === '' ? undefined : usdFeeOrNull(f.fee);
  if (fee === null) return { error: t('manualInvalidFee'), field: 'fee' };
  if (!ISO_DATE.test(f.filledOn)) return { error: t('manualInvalidDate'), field: 'filledOn' };
  return { value: { side: f.side, shares, price, fee, filledOn: f.filledOn } };
}
