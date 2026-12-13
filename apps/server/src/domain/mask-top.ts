import { decodeUpright, encodeUpright, type MaskResult } from './mask-pixels'

/** The share of the image height, from the top, that is blacked out when the read says an account is shown (this phone and broker layout: the account bar sits in the top ~16%). */
export const MASK_TOP_FRACTION = 0.18

/**
 * When `shown` (the read says an account number or holder name is on the image), blacks out the top `MASK_TOP_FRACTION` of the
 * height, full width, rows `0 .. round(height * 0.18)`, re-encoding in the type it came in (JPEG at quality 90). Not shown leaves
 * the image as it is, undecoded. A type or body that cannot be decoded is `undecodable`: the caller must not keep it unmasked. The
 * image is turned upright first, so the rows are those of the displayed picture and the stored image is upright with no orientation
 * tag; an animated image keeps its first frame.
 */
export async function maskTop(image: { bytes: Uint8Array; mime: string }, shown: boolean): Promise<MaskResult> {
  if (!shown) return { bytes: image.bytes, mime: image.mime, masked: false }
  const img = await decodeUpright(image)
  if (!img) return { error: 'undecodable' }
  const rows = Math.min(img.height, Math.round(img.height * MASK_TOP_FRACTION))
  if (rows === 0) return { bytes: image.bytes, mime: image.mime, masked: false }
  img.data.fill(0, 0, rows * img.width * img.channels)
  const bytes = await encodeUpright(img)
  return bytes ? { bytes, mime: image.mime, masked: true } : { error: 'undecodable' }
}
