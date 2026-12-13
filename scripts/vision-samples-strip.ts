/**
 * Takes the embedded data (camera Exif, XMP, IPTC, comments, text chunks, a modified-time chunk) out of a picture without decoding or re-encoding it,
 * so the pixels cannot change. Used by `scripts/pull-vision-samples.ts` on every picture it pulls.
 *
 * `none`: nothing to take out; `stripped`: it was taken out; `kept`: the picture is returned as it is because it does not parse, or (JPEG) its Exif
 * turns the picture and taking it out would turn the picture; `unchecked`: a type this does not read (WebP, GIF).
 */
export type StripOutcome = 'none' | 'stripped' | 'kept' | 'unchecked'

const SAME = (bytes: Uint8Array, result: StripOutcome): { bytes: Uint8Array; result: StripOutcome } => ({ bytes, result })

// APP1 (Exif, XMP), APP3 to APP13 (IPTC and others), APP15 and the comment keep nothing a picture needs; APP0, APP2 (colour profile) and APP14 (Adobe) stay.
const dropsJpegMarker = (m: number): boolean => m === 0xe1 || (m >= 0xe3 && m <= 0xed) || m === 0xef || m === 0xfe

/** The Exif orientation of an APP1 body (1 when there is none or it cannot be read). */
function exifOrientation(body: Uint8Array): number {
  const head = String.fromCharCode(...body.subarray(0, 6))
  if (head !== 'Exif\0\0' || body.length < 14) return 1
  const little = body[6] === 0x49
  const u16 = (at: number) => (at + 2 <= body.length ? (little ? body[at]! | (body[at + 1]! << 8) : (body[at]! << 8) | body[at + 1]!) : 0)
  const u32 = (at: number) => (little ? u16(at) | (u16(at + 2) << 16) : (u16(at) << 16) | u16(at + 2)) >>> 0
  const ifd = 6 + u32(10)
  const count = u16(ifd)
  for (let k = 0; k < count; k++) {
    const entry = ifd + 2 + k * 12
    if (u16(entry) === 0x0112) return u16(entry + 8) || 1
  }
  return 1
}

function stripJpeg(b: Uint8Array): { bytes: Uint8Array; result: StripOutcome } {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return SAME(b, 'kept')
  const kept: Uint8Array[] = [b.subarray(0, 2)]
  let dropped = false
  let i = 2
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return SAME(b, 'kept')
    const marker = b[i + 1]!
    if (marker === 0xff) { kept.push(b.subarray(i, i + 1)); i += 1; continue }
    if (marker === 0xda || marker === 0xd9) { kept.push(b.subarray(i)); i = b.length; break }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { kept.push(b.subarray(i, i + 2)); i += 2; continue }
    if (i + 4 > b.length) return SAME(b, 'kept')
    const length = (b[i + 2]! << 8) | b[i + 3]!
    if (length < 2 || i + 2 + length > b.length) return SAME(b, 'kept')
    const segment = b.subarray(i, i + 2 + length)
    if (!dropsJpegMarker(marker)) kept.push(segment)
    else {
      if (marker === 0xe1 && exifOrientation(segment.subarray(4)) !== 1) return SAME(b, 'kept')
      dropped = true
    }
    i += 2 + length
  }
  if (!dropped) return SAME(b, 'none')
  const out = new Uint8Array(kept.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of kept) { out.set(p, at); at += p.length }
  return { bytes: out, result: 'stripped' }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const PNG_DROPPED = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'])

function stripPng(b: Uint8Array): { bytes: Uint8Array; result: StripOutcome } {
  if (b.length < 20 || !PNG_SIGNATURE.every((v, k) => b[k] === v)) return SAME(b, 'kept')
  const kept: Uint8Array[] = [b.subarray(0, 8)]
  let dropped = false
  let i = 8
  while (i < b.length) {
    if (i + 12 > b.length) return SAME(b, 'kept')
    const length = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0
    const end = i + 12 + length
    if (end > b.length) return SAME(b, 'kept')
    if (PNG_DROPPED.has(String.fromCharCode(...b.subarray(i + 4, i + 8)))) dropped = true
    else kept.push(b.subarray(i, end))
    i = end
  }
  if (!dropped) return SAME(b, 'none')
  const out = new Uint8Array(kept.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of kept) { out.set(p, at); at += p.length }
  return { bytes: out, result: 'stripped' }
}

export function stripMetadata(bytes: Uint8Array, mime: string): { bytes: Uint8Array; result: StripOutcome } {
  if (mime === 'image/jpeg') return stripJpeg(bytes)
  if (mime === 'image/png') return stripPng(bytes)
  return SAME(bytes, 'unchecked')
}
