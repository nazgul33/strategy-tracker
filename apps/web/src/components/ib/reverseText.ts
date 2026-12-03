// The reverse-mode threshold as the owner types it: a number with one decimal, kept in tenths. Integer maths only.
import type { IbSplits } from '../../api.ib.types';

/** '' → null (the default); up to three digits with at most one decimal → tenths ('17.5' → 175, '17' → 170); anything else → 'invalid'. */
export function parseReverseText(text: string): number | null | 'invalid' {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const m = /^(\d{1,3})(?:\.(\d))?$/.exec(trimmed);
  return m ? Number(m[1]) * 10 + Number(m[2] ?? '0') : 'invalid';
}

/** Tenths as the field shows them: null or undefined → '', 175 → '17.5', 170 → '17.0'. */
export function reverseInputText(tenths: number | null | undefined): string {
  if (tenths === null || tenths === undefined) return '';
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/** The allowed range: at least half the splits and below the splits, in tenths 5 × splits to 10 × splits − 1. */
export function reverseFitsSplits(tenths: number, splits: IbSplits): boolean {
  return tenths >= 5 * splits && tenths <= 10 * splits - 1;
}
