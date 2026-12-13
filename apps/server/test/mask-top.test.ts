import { describe, expect, test } from 'bun:test'
import sharp from 'sharp'
import { MASK_TOP_FRACTION, maskTop } from '../src/domain/mask-top'

const GREY = { r: 200, g: 200, b: 200 }
const W = 1000
const H = 2000

async function grey(format: 'png' | 'jpeg' | 'webp' | 'gif', width = W, height = H): Promise<Uint8Array> {
  const img = sharp({ create: { width, height, channels: 3, background: GREY } })
  return new Uint8Array(await img[format]().toBuffer())
}

async function pixels(bytes: Uint8Array) {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, channels: info.channels }
}

const row = (p: Awaited<ReturnType<typeof pixels>>, y: number) => p.data.subarray(y * p.width * p.channels, (y + 1) * p.width * p.channels)
const allBlack = (r: Uint8Array) => r.every((v) => v === 0)
const allGrey = (r: Uint8Array) => r.every((v) => v === 200)

const blackUpTo = (p: Awaited<ReturnType<typeof pixels>>, rows: number) => {
  for (let y = 0; y < p.height; y++) if (allBlack(row(p, y)) !== y < rows) return false
  return true
}

describe('maskTop', () => {
  test('the fraction is 18%', () => {
    expect(MASK_TOP_FRACTION).toBe(0.18)
  })

  test('shown blacks out rows 0..360 of a 1000x2000 PNG across the full width and nothing else', async () => {
    const out = await maskTop({ bytes: await grey('png'), mime: 'image/png' }, true)
    if ('error' in out) throw new Error(out.error)
    expect(out.masked).toBe(true)
    expect(out.mime).toBe('image/png')
    const p = await pixels(out.bytes)
    expect([p.width, p.height]).toEqual([W, H])
    expect(blackUpTo(p, 360)).toBe(true)
  })

  test('the rows are round(height * 0.18): 100 -> 18, 50 -> 9, 1000 -> 180, 203 -> 37', async () => {
    for (const [h, rows] of [[100, 18], [50, 9], [1000, 180], [203, 37]] as const) {
      const out = await maskTop({ bytes: await grey('png', 40, h), mime: 'image/png' }, true)
      if ('error' in out) throw new Error(out.error)
      expect([h, blackUpTo(await pixels(out.bytes), rows)]).toEqual([h, true])
    }
  })

  test('not shown returns masked false, the same type and identical bytes, without decoding', async () => {
    const bytes = await grey('png', 50, 50)
    const out = await maskTop({ bytes, mime: 'image/png' }, false)
    if ('error' in out) throw new Error(out.error)
    expect(out.masked).toBe(false)
    expect(out.mime).toBe('image/png')
    expect(Buffer.from(out.bytes).equals(Buffer.from(bytes))).toBe(true)
    expect(await maskTop({ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }, false)).toMatchObject({ masked: false })
  })

  test('an EXIF-rotated JPEG is masked in the displayed frame and stored upright', async () => {
    const stored = new Uint8Array(await sharp({ create: { width: 200, height: 400, channels: 3, background: GREY } }).withMetadata({ orientation: 6 }).jpeg().toBuffer())
    expect((await sharp(stored).metadata()).orientation).toBe(6)
    const out = await maskTop({ bytes: stored, mime: 'image/jpeg' }, true)
    if ('error' in out) throw new Error(out.error)
    const meta = await sharp(out.bytes).metadata()
    expect([meta.width, meta.height, meta.orientation]).toEqual([400, 200, undefined])
    const p = await pixels(out.bytes)
    expect([0, 35, 36].map((y) => row(p, y).every((v) => v < 8))).toEqual([true, true, false])
    expect(row(p, 120).every((v) => v > 190)).toBe(true)
  })

  test('JPEG keeps its type', async () => {
    const out = await maskTop({ bytes: await grey('jpeg'), mime: 'image/jpeg' }, true)
    if ('error' in out) throw new Error(out.error)
    expect(out.masked).toBe(true)
    expect(out.mime).toBe('image/jpeg')
    expect((await sharp(out.bytes).metadata()).format).toBe('jpeg')
    const p = await pixels(out.bytes)
    expect(row(p, 100).every((v) => v < 8)).toBe(true)
    expect(row(p, 600).every((v) => v > 190)).toBe(true)
  })

  test('WebP and GIF keep their type', async () => {
    for (const [format, mime] of [['webp', 'image/webp'], ['gif', 'image/gif']] as const) {
      const out = await maskTop({ bytes: await grey(format, 200, 400), mime }, true)
      if ('error' in out) throw new Error(out.error)
      expect(out.mime).toBe(mime)
      expect((await sharp(out.bytes).metadata()).format).toBe(format)
      expect(allBlack((await pixels(out.bytes)).data.subarray(30 * 200 * 3, 31 * 200 * 3))).toBe(true)
    }
  })

  test('an undecodable type or body returns undecodable', async () => {
    const png = await grey('png', 20, 20)
    expect(await maskTop({ bytes: png, mime: 'application/pdf' }, true)).toEqual({ error: 'undecodable' })
    expect(await maskTop({ bytes: new Uint8Array([1, 2, 3, 4]), mime: 'image/png' }, true)).toEqual({ error: 'undecodable' })
    expect(await maskTop({ bytes: new Uint8Array(0), mime: 'image/jpeg' }, true)).toEqual({ error: 'undecodable' })
  })

  test('an image with transparency or one grey channel is masked too', async () => {
    const rgba = new Uint8Array(await sharp({ create: { width: 40, height: 100, channels: 4, background: { r: 200, g: 200, b: 200, alpha: 0.5 } } }).png().toBuffer())
    const a = await maskTop({ bytes: rgba, mime: 'image/png' }, true)
    if ('error' in a) throw new Error(a.error)
    expect(allBlack(row(await pixels(a.bytes), 17))).toBe(true)
    const mono = new Uint8Array(await sharp({ create: { width: 40, height: 100, channels: 3, background: GREY } }).greyscale().png().toBuffer())
    const b = await maskTop({ bytes: mono, mime: 'image/png' }, true)
    if ('error' in b) throw new Error(b.error)
    expect(allBlack(row(await pixels(b.bytes), 17))).toBe(true)
  })
})
