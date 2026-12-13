import { describe, expect, test } from 'bun:test'
import sharp from 'sharp'
import type { PrivateBox } from '@st/ingest'
import { maskBands } from '../src/domain/mask-bands'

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

const band = (y1: number, y2: number, what: PrivateBox['what'] = 'account number'): PrivateBox => ({ what, box: [100, y1, 600, y2] })

describe('maskBands', () => {
  test('a band over 140..165 of a 1000x2000 PNG blacks out rows 260..350 across the full width and nothing else', async () => {
    const out = await maskBands({ bytes: await grey('png'), mime: 'image/png' }, [band(140, 165)])
    if ('error' in out) throw new Error(out.error)
    expect(out.masked).toBe(true)
    expect(out.mime).toBe('image/png')
    const p = await pixels(out.bytes)
    expect([p.width, p.height]).toEqual([W, H])
    for (let y = 0; y < H; y++) {
      const r = row(p, y)
      if (y >= 260 && y < 350) expect(allBlack(r)).toBe(true)
      else expect(allGrey(r)).toBe(true)
    }
  })

  test('two boxes are both blacked out, and a box touching an edge is clamped to the image', async () => {
    const out = await maskBands({ bytes: await grey('png', 100, 1000), mime: 'image/png' }, [band(0, 5), band(995, 1000, 'holder name'), band(500, 510)])
    if ('error' in out) throw new Error(out.error)
    const p = await pixels(out.bytes)
    const black = (y: number) => allBlack(row(p, y))
    expect([black(0), black(14), black(15), black(500), black(519), black(520), black(984), black(985), black(999)])
      .toEqual([true, true, false, true, true, false, false, true, true])
  })

  test('a one-line box is widened to the margin on both sides', async () => {
    const out = await maskBands({ bytes: await grey('png', 100, 1000), mime: 'image/png' }, [band(500, 500)])
    if ('error' in out) throw new Error(out.error)
    const p = await pixels(out.bytes)
    expect([489, 490, 509, 510].map((y) => allBlack(row(p, y)))).toEqual([false, true, true, false])
  })

  test('an EXIF-rotated JPEG is masked in the displayed frame and stored upright', async () => {
    const stored = new Uint8Array(await sharp({ create: { width: 200, height: 400, channels: 3, background: GREY } }).withMetadata({ orientation: 6 }).jpeg().toBuffer())
    expect((await sharp(stored).metadata()).orientation).toBe(6)
    const out = await maskBands({ bytes: stored, mime: 'image/jpeg' }, [band(100, 150)])
    if ('error' in out) throw new Error(out.error)
    const meta = await sharp(out.bytes).metadata()
    expect([meta.width, meta.height, meta.orientation]).toEqual([400, 200, undefined])
    const p = await pixels(out.bytes)
    expect([17, 18, 31, 32].map((y) => row(p, y).every((v) => v < 8))).toEqual([false, true, true, false])
  })

  test('JPEG keeps its type', async () => {
    const out = await maskBands({ bytes: await grey('jpeg'), mime: 'image/jpeg' }, [band(140, 165)])
    if ('error' in out) throw new Error(out.error)
    expect(out.masked).toBe(true)
    expect(out.mime).toBe('image/jpeg')
    expect((await sharp(out.bytes).metadata()).format).toBe('jpeg')
    const p = await pixels(out.bytes)
    expect(row(p, 300).every((v) => v < 8)).toBe(true)
    expect(row(p, 100).every((v) => v > 190)).toBe(true)
  })

  test('WebP and GIF keep their type', async () => {
    for (const [format, mime] of [['webp', 'image/webp'], ['gif', 'image/gif']] as const) {
      const out = await maskBands({ bytes: await grey(format, 200, 400), mime }, [band(140, 165)])
      if ('error' in out) throw new Error(out.error)
      expect(out.mime).toBe(mime)
      expect((await sharp(out.bytes).metadata()).format).toBe(format)
      expect(allBlack((await pixels(out.bytes)).data.subarray(60 * 200 * 3, 61 * 200 * 3))).toBe(true)
    }
  })

  test('no boxes returns masked false and identical bytes', async () => {
    const bytes = await grey('png', 50, 50)
    const out = await maskBands({ bytes, mime: 'image/png' }, [])
    if ('error' in out) throw new Error(out.error)
    expect(out.masked).toBe(false)
    expect(out.mime).toBe('image/png')
    expect(Buffer.from(out.bytes).equals(Buffer.from(bytes))).toBe(true)
  })

  test('an undecodable type or body returns undecodable', async () => {
    const png = await grey('png', 20, 20)
    expect(await maskBands({ bytes: png, mime: 'application/pdf' }, [band(1, 2)])).toEqual({ error: 'undecodable' })
    expect(await maskBands({ bytes: new Uint8Array([1, 2, 3, 4]), mime: 'image/png' }, [band(1, 2)])).toEqual({ error: 'undecodable' })
    expect(await maskBands({ bytes: new Uint8Array(0), mime: 'image/jpeg' }, [band(1, 2)])).toEqual({ error: 'undecodable' })
  })

  test('an image with transparency or one grey channel is masked too', async () => {
    const rgba = new Uint8Array(await sharp({ create: { width: 40, height: 100, channels: 4, background: { r: 200, g: 200, b: 200, alpha: 0.5 } } }).png().toBuffer())
    const a = await maskBands({ bytes: rgba, mime: 'image/png' }, [band(400, 500)])
    if ('error' in a) throw new Error(a.error)
    expect(allBlack(row(await pixels(a.bytes), 45))).toBe(true)
    const mono = new Uint8Array(await sharp({ create: { width: 40, height: 100, channels: 3, background: GREY } }).greyscale().png().toBuffer())
    const b = await maskBands({ bytes: mono, mime: 'image/png' }, [band(400, 500)])
    if ('error' in b) throw new Error(b.error)
    expect(allBlack(row(await pixels(b.bytes), 45))).toBe(true)
  })
})
