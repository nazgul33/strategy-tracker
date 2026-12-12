// Pure text helpers shared by the VR and IB Pending tabs: a price as read from a screenshot and a fill named in a sentence.
import type { Translate } from '../../errortext';
import { isoDate, priceUsd } from '../../format';

/**
 * A price read from a screenshot (myriadth string) as `$44.39`, or with up to four decimals when the third or fourth
 * is not zero (`$44.3912`, `$44.391`), so a reading is never shown rounded. Bigint math only; `—` for a non-integer.
 */
export function readPriceUsd(myriadths: string): string {
  const whole = myriadths.trim();
  if (!/^\d+$/.test(whole)) return '—';
  const value = BigInt(whole);
  const fraction = (value % 10_000n).toString().padStart(4, '0');
  if (fraction.endsWith('00')) return priceUsd(whole);
  const dollars = priceUsd((value - (value % 10_000n)).toString()).slice(0, -3);
  return `${dollars}.${fraction.replace(/0+$/, '')}`;
}

export interface PendingFillFields {
  side: 'buy' | 'sell';
  shares: number;
  price: string;
  filledOn: string;
}

/** A fill as a sentence names it (the summary of Confirm all, the label of a row's buttons): side, shares, price (as read) and date, worded by the strategy's own `fillKey`. */
export const pendingFillText = (t: Translate, row: PendingFillFields, fillKey: string): string =>
  t(fillKey, {
    side: t(row.side === 'buy' ? 'orderSideBuy' : 'orderSideSell'),
    shares: row.shares,
    price: readPriceUsd(row.price),
    date: isoDate(row.filledOn),
  });
