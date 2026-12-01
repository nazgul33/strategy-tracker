const MILLION = 1_000_000;
const TOLERANCE_PERCENT = 2;

export interface HoldHint {
  kind: 'split' | 'reverse';
  n: number;
}

/**
 * What a hold's factor (the fetched close over the stored one, in millionths) looks like: within 2% of 1/n is an n-for-1 split
 * (the price fell to a n-th), within 2% of n a 1-for-n reverse split; n is a whole number from 2 to 100. Integer arithmetic only.
 */
export function holdHint(factorPpm: number | null): HoldHint | null {
  if (factorPpm === null || !Number.isFinite(factorPpm) || factorPpm <= 0) return null;
  const splitN = Math.round(MILLION / factorPpm);
  if (splitN >= 2 && splitN <= 100 && Math.abs(factorPpm * splitN - MILLION) * 100 <= TOLERANCE_PERCENT * MILLION) {
    return { kind: 'split', n: splitN };
  }
  const reverseN = Math.round(factorPpm / MILLION);
  if (reverseN >= 2 && reverseN <= 100 && Math.abs(factorPpm - reverseN * MILLION) * 100 <= TOLERANCE_PERCENT * reverseN * MILLION) {
    return { kind: 'reverse', n: reverseN };
  }
  return null;
}

/** The factor with two decimals, a dot and no grouping, in either language: 500000 is `0.50`, 4000000 is `4.00`. */
export function factorText(factorPpm: number): string {
  const hundredths = Math.round(factorPpm / 10_000);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
}
