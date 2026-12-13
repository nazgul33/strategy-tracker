/** A row of the screenshot that shows the account number or the holder's name; `box` is [x1, y1, x2, y2], normalised to 0-1000. */
export interface PrivateBox { what: 'account number' | 'holder name'; box: [number, number, number, number] }

const WHAT = new Set(['account number', 'holder name']);
const FRAME = 1000;

/** The margin a band keeps above and below a reported row: 1% of the 0-1000 frame. `maskBands` and the sample check share it. */
export const MASK_MARGIN = 10;

const clamp = (n: number): number => Math.min(FRAME, Math.max(0, n));

/**
 * The privacy part of a read: `null` when the reply has no `private` list (the model gave no answer), else the entries that name an
 * account number or a holder name and carry four finite numbers. Each box is clamped to the 0-1000 frame (so a box that overshoots
 * still hides its row) and its corners are put in order; a one-line box is kept, the margin of a band widens it. Anything else is
 * ignored; the text the model read is never kept.
 */
export function normalizePrivate(raw: unknown): PrivateBox[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PrivateBox[] = [];
  for (const entry of raw) {
    const what = entry?.what;
    const box = entry?.box;
    if (typeof what !== 'string' || !WHAT.has(what)) continue;
    if (!Array.isArray(box) || box.length !== 4 || !box.every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    const [xa, ya, xb, yb] = box.map(clamp) as [number, number, number, number];
    out.push({ what: what as PrivateBox['what'], box: [Math.min(xa, xb), Math.min(ya, yb), Math.max(xa, xb), Math.max(ya, yb)] });
  }
  return out;
}
