import sharp from 'sharp'

export type MaskResult = { bytes: Uint8Array; mime: string; masked: boolean } | { error: 'undecodable' }

const JPEG_QUALITY = 90
const WEBP_QUALITY = 90

type Format = 'jpeg' | 'png' | 'webp' | 'gif'
const FORMAT: Record<string, Format> = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }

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
