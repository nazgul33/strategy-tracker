// The rules of the test-sample popup that need no screen: which reads are ticked and how a drag on the display becomes a rectangle in image pixels.
import type { MaskRectDto, VisionSampleReadDto, VisionSampleReadsDto } from './api.types';

/**
 * Whether the popup ticks a read at first: a confirmed read (its expected values are what was booked) and a duplicate, conflict or set-aside
 * read (as read) are ticked; a rejected one, one no capture took (other ticker) and one nobody decided are not. A decision beats the
 * disposition, so a dismissed conflict stays unticked.
 */
export function defaultIncluded(read: Pick<VisionSampleReadDto, 'outcome' | 'disposition'>): boolean {
  if (read.outcome !== null) return read.outcome === 'confirmed';
  return read.disposition === 'duplicate' || read.disposition === 'conflict' || read.disposition === 'set-aside';
}

/** The ids ticked when the popup opens: what was chosen when the screenshot was marked, else the rules above. */
export function initialIncluded(data: VisionSampleReadsDto): Set<number> {
  return new Set(data.reads.filter((r) => (data.marked ? r.sampleExpected : defaultIncluded(r))).map((r) => r.id));
}

/**
 * A pointer position as image pixels: the point's place in the box the image is shown in (`getBoundingClientRect` of the image),
 * scaled by natural size over shown size, and held inside the image. Null when the box has no size (the image is not shown yet).
 */
export function toImagePixels(
  point: { clientX: number; clientY: number },
  box: { left: number; top: number; width: number; height: number },
  natural: { width: number; height: number },
): [number, number] | null {
  if (box.width <= 0 || box.height <= 0 || natural.width <= 0 || natural.height <= 0) return null;
  const x = ((point.clientX - box.left) * natural.width) / box.width;
  const y = ((point.clientY - box.top) * natural.height) / box.height;
  const clamp = (v: number, max: number) => Math.round(Math.min(max, Math.max(0, v)));
  return [clamp(x, natural.width), clamp(y, natural.height)];
}

/** The smallest side, in image pixels, of a rectangle worth keeping: a tap or a hair-thin drag draws nothing. */
export const MIN_RECT_SIDE = 2;

/** A rectangle (x, y, width, height) from two corners dragged in any direction; null when it is thinner than `MIN_RECT_SIDE`. */
export function rectFrom(a: readonly [number, number], b: readonly [number, number]): MaskRectDto | null {
  const w = Math.abs(a[0] - b[0]);
  const h = Math.abs(a[1] - b[1]);
  return w < MIN_RECT_SIDE || h < MIN_RECT_SIDE ? null : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), w, h];
}
