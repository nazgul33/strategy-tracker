import { describe, test, expect } from 'bun:test'
import { checkSamples, compareRead, configFromEnv, listImages, renderResults, SAMPLES_DIR, SAMPLES_TODAY } from './check-vision-samples'
import { EXPECTED } from './check-vision-samples-expected'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const CFG = { baseUrl: 'http://x', apiKey: 'secret-key', model: 'm', maxTokens: 4096, today: SAMPLES_TODAY }

// A fake vision endpoint: the image bytes of the request name the sample, and the reply is that sample's expected table.
function fakeVision(mutate: (image: string, fills: any[]) => any[] = (_, f) => f): typeof fetch {
  const byBase64 = new Map(Object.keys(EXPECTED).map((n) => [readFileSync(join(SAMPLES_DIR, n)).toString('base64'), n]))
  return (async (_url: any, init?: RequestInit) => {
    const content = JSON.parse(String(init?.body)).messages[0].content as { type: string; image_url?: { url: string } }[]
    const b64 = content.find((c) => c.type === 'image_url')!.image_url!.url.split(',')[1]!
    const image = byBase64.get(b64)!
    const fills = mutate(image, EXPECTED[image]!.fills.map((f) => ({
      side: f.side, ticker: f.ticker, shares: String(f.shares), price: f.price, date: f.date, orderType: f.orderType,
      ...(f.orderPrice === null ? {} : { orderPrice: f.orderPrice }), ...(f.orderedShares === null ? {} : { orderedShares: String(f.orderedShares) }),
      ...(f.orderTime === null ? {} : { orderTime: f.orderTime }),
    })))
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills }) } }] }) }
  }) as unknown as typeof fetch
}

describe('check-vision-samples', () => {
  test('the expected table names exactly the images on disk', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(listImages(SAMPLES_DIR))
  })

  test('every expected date is inside the 45-day window of the sample day, and the multi-day rows carry the trade date, not the settlement date', () => {
    for (const { fills } of Object.values(EXPECTED)) {
      for (const f of fills) expect(Math.abs(Date.parse(f.date) - Date.parse(SAMPLES_TODAY))).toBeLessThan(45 * 86_400_000)
    }
    expect(EXPECTED['IMG_2109.jpg']!.fills.map((f) => f.date)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'])
  })

  test('a read equal to the expected table passes every image through the real extractor', async () => {
    const results = await checkSamples({ dir: SAMPLES_DIR, cfg: CFG, timeoutMs: 5000, fetchImpl: fakeVision() })
    expect(results.filter((r) => !r.pass)).toEqual([])
    expect(results).toHaveLength(Object.keys(EXPECTED).length)
  })

  test('a settlement date for a trade date fails the multi-day image, with a diff naming the date', async () => {
    const settlement: Record<string, string> = { '2026-11-10': '2026-11-13', '2026-11-11': '2026-11-13', '2026-11-12': '2026-11-16', '2026-11-13': '2026-11-17' }
    const fetchImpl = fakeVision((image, fills) => (image === 'IMG_2109.jpg' ? fills.map((f) => ({ ...f, date: settlement[f.date] })) : fills))
    const results = await checkSamples({ dir: SAMPLES_DIR, cfg: CFG, timeoutMs: 5000, fetchImpl })
    expect(results.filter((r) => !r.pass).map((r) => r.image)).toEqual(['IMG_2109.jpg'])
    expect(results.find((r) => !r.pass)!.diffs.some((d) => d.includes('date: expected "2026-11-10", got "2026-11-13"'))).toBe(true)
    expect(renderResults(results)).toContain('FAIL  IMG_2109.jpg')
  })

  test('compareRead: an unexecuted sheet must read empty; a guessed order column on the multi-day view fails', () => {
    expect(compareRead([], { ok: false, reason: 'empty', detail: 'no valid fills' })).toEqual([])
    expect(compareRead([], { ok: true, fills: [{ side: 'sell', ticker: 'SOXL', shares: 1, price: '1.0000' }] })).toHaveLength(1)
    const [row] = EXPECTED['IMG_2109.jpg']!.fills
    const guessed = { side: row!.side, ticker: row!.ticker, shares: row!.shares, price: row!.price, date: row!.date, orderType: '매수', orderTime: '22:00:25' }
    expect(compareRead([row!], { ok: true, fills: [guessed] })).toEqual([expect.stringContaining('orderTime: expected null')])
  })

  test('configFromEnv names what is missing without printing a value, and clamps the timeout', () => {
    const none = configFromEnv({})
    expect('problems' in none && none.problems).toEqual(['VISION_BASE_URL is not set', 'VISION_MODEL is not set', 'VISION_API_KEY is not set'])
    expect('problems' in configFromEnv({ VISION_BASE_URL: 'u', VISION_MODEL: 'm', VISION_API_KEY: 'k', VISION_TIMEOUT_SEC: '1' })).toBe(true)
    const ok = configFromEnv({ VISION_BASE_URL: 'http://h/v1/', VISION_MODEL: 'm', VISION_API_KEY: 'secret-key', VISION_TIMEOUT_SEC: '30' })
    expect('cfg' in ok && ok.cfg.baseUrl).toBe('http://h/v1')
    expect('cfg' in ok && ok.timeoutMs).toBe(30_000)
    expect(JSON.stringify(none)).not.toContain('secret-key')
  })
})
