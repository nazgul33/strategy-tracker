// The words shared by the simulator's and a run's cycle tables: a result as a percent of the pool and its text colour.

/** Cents against a pool as a signed percent with one decimal, half away from zero, integer arithmetic only: (291430, 1000000) -> '+29.1%'. */
export function percentText(cents: number, poolCents: number): string {
  if (poolCents <= 0) return '—';
  const tenths = Math.floor((Math.abs(cents) * 2000 + poolCents) / (2 * poolCents));
  if (tenths === 0) return '0.0%';
  return `${cents < 0 ? '-' : '+'}${Math.floor(tenths / 10)}.${tenths % 10}%`;
}

/** The text colour of a result by its sign. */
export const TONE_CLASS = { positive: 'text-positive', negative: 'text-destructive', neutral: '' } as const;
