import { describe, expect, test } from 'bun:test'
import sharp from 'sharp'
import { maskRects } from '../src/domain/mask-rects'

const W = 400
const H = 300

async function grey(format: 'png' | 'jpeg', width = W, height = H): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 200, b: 200 } } })[format]().toBuffer())
}

async function pixels(bytes: Uint8Array) {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { at: (x: number, y: number) => data[(y * info.width + x) * info.channels]!, width: info.width, height: info.height }
}

describe('maskRects', () => {
  test('blacks out each rectangle (x, y, width, height in image pixels) and nothing else, in the type it came in', async () => {
    const out = await maskRects({ bytes: await grey('png'), mime: 'image/png' }, [[10, 20, 30, 40], [300, 250, 50, 20]])
    if ('error' in out) throw new Error(out.error)
    expect(out.mime).toBe('image/png')
    const p = await pixels(out.bytes)
    expect([p.width, p.height]).toEqual([W, H])
    const inside = (x: number, y: number) => (x >= 10 && x < 40 && y >= 20 && y < 60) || (x >= 300 && x < 350 && y >= 250 && y < 270)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) expect(p.at(x, y)).toBe(inside(x, y) ? 0 : 200)
  })

  test('a rectangle that reaches past the edge is clipped; fractions grow the area to whole pixels', async () => {
    const out = await maskRects({ bytes: await grey('png'), mime: 'image/png' }, [[380.4, 290.2, 100, 100]])
    if ('error' in out) throw new Error(out.error)
    const p = await pixels(out.bytes)
    expect(p.at(379, 299)).toBe(200)
    expect(p.at(380, 290)).toBe(0)
    expect(p.at(399, 299)).toBe(0)
    expect(p.at(380, 289)).toBe(200)
  })

  test('a JPEG stays a JPEG', async () => {
    const out = await maskRects({ bytes: await grey('jpeg'), mime: 'image/jpeg' }, [[0, 0, 100, 100]])
    if ('error' in out) throw new Error(out.error)
    expect((await sharp(out.bytes).metadata()).format).toBe('jpeg')
    expect((await pixels(out.bytes)).at(50, 50)).toBeLessThan(10)
  })

  test('nothing to black out is `no-area`: no rectangles, an empty one, one outside the image or one that is not finite', async () => {
    const image = { bytes: await grey('png'), mime: 'image/png' }
    for (const rects of [[], [[10, 10, 0, 5]], [[10, 10, 5, -3]], [[500, 10, 5, 5]], [[Number.NaN, 0, 5, 5]], [[0, 0, Number.POSITIVE_INFINITY, 5]]] as number[][][]) {
      expect(await maskRects(image, rects as never)).toEqual({ error: 'no-area' })
    }
  })

  test('a type or body that cannot be decoded is `undecodable`', async () => {
    expect(await maskRects({ bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }, [[0, 0, 5, 5]])).toEqual({ error: 'undecodable' })
    expect(await maskRects({ bytes: await grey('png'), mime: 'image/bmp' }, [[0, 0, 5, 5]])).toEqual({ error: 'undecodable' })
  })
})
