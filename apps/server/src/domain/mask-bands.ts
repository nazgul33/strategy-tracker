import sharp from 'sharp'
import { MASK_MARGIN, type PrivateBox } from '@st/ingest'

export type MaskResult = { bytes: Uint8Array; mime: string; masked: boolean } | { error: 'undecodable' }

const JPEG_QUALITY = 90
const WEBP_QUALITY = 90

type Format = 'jpeg' | 'png' | 'webp' | 'gif'
const FORMAT: Record<string, Format> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

// The pixel rows a box covers with its margin: [top, bottom) clamped to the image. The epsilon keeps whole numbers whole.
function rowsOf(box: PrivateBox['box'], height: number): [number, number] | null {
  const top = Math.max(0, Math.floor((height * (box[1] - MASK_MARGIN)) / 1000 + 1e-9))
  const bottom = Math.min(height, Math.ceil((height * (box[3] + MASK_MARGIN)) / 1000 - 1e-9))
  return bottom > top ? [top, bottom] : null
}

export type Upright = { data: Buffer; width: number; height: number; channels: 1 | 2 | 3 | 4; format: Format }

/** The image turned upright, as 8-bit sRGB pixels with no alpha; null for a type or body that cannot be decoded. */
export async function decodeUpright(image: { bytes: Uint8Array; mime: string }): Promise<Upright | null> {
  const format = FORMAT[image.mime]
  if (!format) return null
  try {
    const { data, info } = await sharp(image.bytes).rotate().removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
    return { data, width: info.width, height: info.height, channels: info.channels as Upright['channels'], format }
  } catch {
    return null
  }
}

/** The pixels encoded again in the type they came in (JPEG at quality 90); null when the encoder fails. */
export async function encodeUpright(img: Upright): Promise<Uint8Array | null> {
  try {
    const encoder = sharp(img.data, { raw: { width: img.width, height: img.height, channels: img.channels } })
    const out = img.format === 'jpeg' ? encoder.jpeg({ quality: JPEG_QUALITY })
      : img.format === 'webp' ? encoder.webp({ quality: WEBP_QUALITY })
      : img.format === 'gif' ? encoder.gif()
      : encoder.png()
    return new Uint8Array(await out.toBuffer())
  } catch {
    return null
  }
}

/**
 * Blacks out a full-width band for each box (its rows, `y1`..`y2`, plus 1% of the height above and below), re-encoding in the type it
 * came in (JPEG at quality 90). No box leaves the image as it is, undecoded. A type or body that cannot be decoded is `undecodable`:
 * the caller must not keep it unmasked. The image is turned upright first, so the bands sit in the displayed frame and the stored
 * image is upright with no orientation tag; an animated image keeps its first frame.
 */
export async function maskBands(image: { bytes: Uint8Array; mime: string }, boxes: PrivateBox[]): Promise<MaskResult> {
  if (boxes.length === 0) return { bytes: image.bytes, mime: image.mime, masked: false }
  const img = await decodeUpright(image)
  if (!img) return { error: 'undecodable' }
  const stride = img.width * img.channels
  let masked = false
  for (const b of boxes) {
    const rows = rowsOf(b.box, img.height)
    if (!rows) continue
    img.data.fill(0, rows[0] * stride, rows[1] * stride)
    masked = true
  }
  if (!masked) return { bytes: image.bytes, mime: image.mime, masked: false }
  const bytes = await encodeUpright(img)
  return bytes ? { bytes, mime: image.mime, masked } : { error: 'undecodable' }
}
