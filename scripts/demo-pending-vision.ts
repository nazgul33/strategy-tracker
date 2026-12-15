/**
 * The fake vision endpoint of the pending demo (scripts/demo-pending.ts, scripts/demo-pending-serve.ts) and what it answers with.
 *
 * It answers by the image: the SHA-256 of the bytes of the first `image_url` of the request. The seed's story images are rendered PNGs, each
 * with its own answer; the sample screenshots of `resources/trade_images/` answer with their expected table, their dates moved onto the days of
 * their story and their ticker set to the story's run. An image nobody knows reads empty (`{ fills: [] }`).
 */
import sharp from '../apps/server/node_modules/sharp'
import type { VisionFill } from './e2e-ctx'

export interface VisionAnswer { fills: VisionFill[]; accountShown: boolean }
export interface StoryImage { name: string; bytes: Uint8Array; answer: VisionAnswer }

export type Story = 'vr' | 'ib' | 'mr'

/** The ticker of each story's run in the demo. */
export const STORY_TICKER: Record<Story, string> = { vr: 'DEMOV', ib: 'DEMOK', mr: 'DEMOM' }

/**
 * The 12 sample screenshots, each feeding one strategy (the answer is one per image, so a sample cannot feed two runs): VR takes the multi-day
 * view and three single-day ones, IB the full-height one with the account bar and three single-day ones (one reads empty), MR the four stop sells.
 */
export const SAMPLE_STORY: Record<string, Story> = {
  'mpop/IMG_2109.jpg': 'vr',
  'mpop/IMG_2110.jpg': 'vr',
  'mpop/IMG_2111.jpg': 'vr',
  'mpop/IMG_2146.jpg': 'vr',
  'mpop/IMG_2103.PNG': 'ib',
  'mpop/IMG_2112.jpg': 'ib',
  'mpop/IMG_2113.jpg': 'ib',
  'mpop/stop/IMG_2140.jpg': 'ib',
  'mpop/stop/IMG_2141.jpg': 'mr',
  'mpop/stop/IMG_2142.jpg': 'mr',
  'mpop/stop/IMG_2143.jpg': 'mr',
  'mpop/stop/IMG_2144.jpg': 'mr',
}

export const imageHash = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A PNG of the title and one line of text per fill: the same input always gives the same bytes, another input other bytes. */
export async function renderStoryImage(title: string, lines: readonly string[]): Promise<Uint8Array> {
  const rowH = 26
  const height = 70 + rowH * lines.length
  const rows = lines.map((l, i) => `<text x="24" y="${96 + rowH * i}" font-family="Helvetica, Arial, sans-serif" font-size="18" fill="#222">${xml(l)}</text>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="${height}"><rect width="100%" height="100%" fill="#f4f1ea"/>`
    + `<text x="24" y="44" font-family="Helvetica, Arial, sans-serif" font-size="26" font-weight="bold" fill="#111">${xml(title)}</text>${rows}</svg>`
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer())
}

/** A sample's fill as `expected.json` has it: a field the picture does not have is null. */
export interface SampleFill {
  side: string; ticker: string; shares: number; price: string
  date?: string | null; orderType?: string | null; orderPrice?: string | null; orderedShares?: number | null; orderTime?: string | null
}

/**
 * The answer of each sample: its fills with the ticker set to the story's and every distinct date moved onto the story's days, the newest
 * date onto the newest day, the next onto the next day; dates beyond the days stay on the last one. A fill with no date stays undated, and a field
 * the picture does not have stays out.
 */
export function sampleAnswers(
  expected: Record<string, { fills: readonly SampleFill[]; account?: boolean }>,
  to: { ticker: string; days: readonly string[] },
): Map<string, VisionAnswer> {
  const out = new Map<string, VisionAnswer>()
  for (const [path, sample] of Object.entries(expected)) {
    const dates = [...new Set(sample.fills.flatMap((f) => (f.date ? [f.date] : [])))].sort().reverse()
    const dayOf = (date: string): string => to.days[Math.min(dates.indexOf(date), to.days.length - 1)]!
    const fills = sample.fills.map((f): VisionFill => ({
      side: f.side, ticker: to.ticker, shares: f.shares, price: f.price,
      ...(f.date ? { date: dayOf(f.date) } : {}),
      ...(f.orderType != null ? { orderType: f.orderType } : {}),
      ...(f.orderPrice != null ? { orderPrice: f.orderPrice } : {}),
      ...(f.orderedShares != null ? { orderedShares: f.orderedShares } : {}),
      ...(f.orderTime != null ? { orderTime: f.orderTime } : {}),
    }))
    out.set(path, { fills, accountShown: sample.account === true })
  }
  return out
}

const dataOf = (url: string): Uint8Array | null => {
  const comma = url.indexOf(',')
  return url.startsWith('data:') && comma > 0 ? new Uint8Array(Buffer.from(url.slice(comma + 1), 'base64')) : null
}

/** A chat-completions endpoint on 127.0.0.1: the answer of the image the request carries, empty for an image `answerOf` does not know. */
export function startFakeVision(answerOf: (hash: string) => VisionAnswer | undefined): { url: string; calls: () => number; stop: () => void } {
  let calls = 0
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      calls++
      const body = (await req.json().catch(() => null)) as { messages?: { content?: unknown }[] } | null
      const parts = Array.isArray(body?.messages?.[0]?.content) ? (body!.messages![0]!.content as { type?: string; image_url?: { url?: string } }[]) : []
      const bytes = dataOf(parts.find((p) => p.type === 'image_url')?.image_url?.url ?? '')
      const answer = (bytes ? answerOf(await imageHash(bytes)) : undefined) ?? { fills: [], accountShown: false }
      return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
    },
  })
  return { url: `http://127.0.0.1:${server.port}/v1`, calls: () => calls, stop: () => { server.stop(true) } }
}
