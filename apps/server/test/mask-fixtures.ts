import sharp from 'sharp'
import type { PrivateBox } from '@st/ingest'

export const H = 200
const W = 100
const GREY = 200

/** The band of this box over a 200-pixel-high image: rows 26 up to 35 (box 140..165 of 1000, plus the 1% margin on both sides). */
export const ACCOUNT: PrivateBox = { what: 'account number', box: [100, 140, 600, 165] }
export const BAND_ROWS = [26, 27, 28, 29, 30, 31, 32, 33, 34]

export type Img = { base64: string; mime: string }

/** A real grey screenshot of the given type (the mask has to decode it). */
export async function grey(format: 'png' | 'jpeg' = 'png', shade = GREY): Promise<Img> {
  const bytes = await sharp({ create: { width: W, height: H, channels: 3, background: { r: shade, g: shade, b: shade } } })[format]().toBuffer()
  return { base64: bytes.toString('base64'), mime: `image/${format}` }
}

/** The indices of the rows that are black all the way across (a JPEG's black is a little off zero). */
export async function blackRows(base64: string): Promise<number[]> {
  const { data, info } = await sharp(Buffer.from(base64, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const stride = info.width * info.channels
  const rows: number[] = []
  for (let y = 0; y < info.height; y++) if (data.subarray(y * stride, (y + 1) * stride).every((v) => v < 12)) rows.push(y)
  return rows
}

const reply = (content: string) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) }) as unknown as Response

/** A vision endpoint that answers every call (read or mask) with these fills and this privacy list; `priv` undefined leaves the list out. `state.priv` can be changed between calls. */
export function visionWith(fills: readonly object[], priv?: readonly object[] | null) {
  const state = { priv }
  const images: string[] = []
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: { type: string; image_url?: { url: string } }[] }[] }
    const url = body.messages[0]!.content.find((c) => c.type === 'image_url')!.image_url!.url
    images.push(url.slice(url.indexOf(',') + 1))
    return reply(JSON.stringify({ fills, ...(state.priv === undefined ? {} : { private: state.priv }) }))
  }) as unknown as typeof fetch
  return { fetchImpl, images, state, calls: () => images.length }
}
