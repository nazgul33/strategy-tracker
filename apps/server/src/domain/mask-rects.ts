import { decodeUpright, encodeUpright } from './mask-bands'

/** A rectangle in the pixels of the upright image: x, y (top left), width, height. */
export type MaskRect = [x: number, y: number, w: number, h: number]

export type RectsResult = { bytes: Uint8Array; mime: string } | { error: 'undecodable' | 'no-area' }

/**
 * Blacks out the rectangles the owner drew over a stored screenshot, re-encoding in the type it came in (as `maskBands` does, and the
 * image is turned upright first, so the rectangles are in the frame the owner saw). A rectangle is clipped to the image and its edges grow
 * to whole pixels; one that is empty, outside the image or not finite is ignored, and when none is left there is nothing to do (`no-area`).
 */
export async function maskRects(image: { bytes: Uint8Array; mime: string }, rects: readonly MaskRect[]): Promise<RectsResult> {
  const img = await decodeUpright(image)
  if (!img) return { error: 'undecodable' }
  const stride = img.width * img.channels
  let any = false
  for (const [x, y, w, h] of rects) {
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue
    const x0 = Math.max(0, Math.floor(x))
    const x1 = Math.min(img.width, Math.ceil(x + w))
    const y0 = Math.max(0, Math.floor(y))
    const y1 = Math.min(img.height, Math.ceil(y + h))
    if (x1 <= x0 || y1 <= y0) continue
    for (let row = y0; row < y1; row++) img.data.fill(0, row * stride + x0 * img.channels, row * stride + x1 * img.channels)
    any = true
  }
  if (!any) return { error: 'no-area' }
  const bytes = await encodeUpright(img)
  return bytes ? { bytes, mime: image.mime } : { error: 'undecodable' }
}
