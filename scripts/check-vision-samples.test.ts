import { describe, test, expect } from 'bun:test'
import { checkSamples, compareRead, configFromEnv, listImages, renderResults, SAMPLES_DIR, SAMPLES_TODAY } from './check-vision-samples'
import { readExpected, type ExpectedImage } from './vision-samples-table'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const EXPECTED = readExpected()

const CFG = { baseUrl: 'http://x', apiKey: 'secret-key', model: 'm', maxTokens: 4096, today: SAMPLES_TODAY }

// The model's privacy part for a sample: the account bar of the full-height sample, nothing for the cropped ones.
const defaultPrivate = (image: string): unknown[] => (EXPECTED[image]!.account ? [{ what: 'account number', box: [60, 142, 700, 162] }] : [])

// A fake vision endpoint: the image bytes of the request name the sample, and the reply is that sample's expected table.
function fakeVision(mutate: (image: string, fills: any[]) => any[] = (_, f) => f, privateOf: (image: string) => unknown[] = defaultPrivate): typeof fetch {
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
    const priv = privateOf(image)
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills, private: priv }) } }] }) }
  }) as unknown as typeof fetch
}

describe('check-vision-samples', () => {
  test('the expected table names exactly the images on disk', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(listImages(SAMPLES_DIR))
  })

  test('every expected date is inside the 45-day window of the sample day, and the multi-day rows carry the trade date, not the settlement date', () => {
    for (const { fills } of Object.values(EXPECTED).filter((e) => e.mode === undefined)) {
      for (const f of fills) expect(Math.abs(Date.parse(f.date!) - Date.parse(SAMPLES_TODAY))).toBeLessThan(45 * 86_400_000)
    }
    expect(EXPECTED['mpop/IMG_2109.jpg']!.fills.map((f) => f.date)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'])
  })

  test('a read equal to the expected table passes every image through the real extractor', async () => {
    const results = await checkSamples({ dir: SAMPLES_DIR, cfg: CFG, timeoutMs: 5000, fetchImpl: fakeVision() })
    expect(results.filter((r) => !r.pass)).toEqual([])
    expect(results).toHaveLength(Object.keys(EXPECTED).length)
  })

  test('a settlement date for a trade date fails the multi-day image, with a diff naming the date', async () => {
    const settlement: Record<string, string> = { '2026-11-10': '2026-11-13', '2026-11-11': '2026-11-13', '2026-11-12': '2026-11-16', '2026-11-13': '2026-11-17' }
    const fetchImpl = fakeVision((image, fills) => (image === 'mpop/IMG_2109.jpg' ? fills.map((f) => ({ ...f, date: settlement[f.date] })) : fills))
    const results = await checkSamples({ dir: SAMPLES_DIR, cfg: CFG, timeoutMs: 5000, fetchImpl })
    expect(results.filter((r) => !r.pass).map((r) => r.image)).toEqual(['mpop/IMG_2109.jpg'])
    expect(results.find((r) => !r.pass)!.diffs.some((d) => d.includes('date: expected "2026-11-10", got "2026-11-13"'))).toBe(true)
    expect(renderResults(results)).toContain('FAIL  mpop/IMG_2109.jpg')
  })

  test('IMG_2103 expects a band covering 14–16.5% of the height; cropped samples expect none', async () => {
    expect(EXPECTED['mpop/IMG_2103.PNG']!.account).toEqual({ from: 140, to: 165 })
    expect(Object.entries(EXPECTED).filter(([, e]) => e.account).map(([n]) => n)).toEqual(['mpop/IMG_2103.PNG'])
    const run = async (privateOf: (image: string) => unknown[]) => (await checkSamples({ dir: SAMPLES_DIR, cfg: CFG, timeoutMs: 5000, fetchImpl: fakeVision((_, f) => f, privateOf) })).filter((r) => !r.pass)
    expect(await run(defaultPrivate)).toEqual([])
    const missed = await run(() => [])
    expect(missed.map((r) => r.image)).toEqual(['mpop/IMG_2103.PNG'])
    expect(missed[0]!.diffs).toEqual([expect.stringContaining('account bar')])
    const low = await run((i) => (i === 'mpop/IMG_2103.PNG' ? [{ what: 'account number', box: [0, 300, 1000, 320] }] : []))
    expect(low.map((r) => r.image)).toEqual(['mpop/IMG_2103.PNG'])
    const edge = await run((i) => (i === 'mpop/IMG_2103.PNG' ? [{ what: 'account number', box: [0, 150, 1000, 156] }, { what: 'holder name', box: [0, 140, 1000, 165] }] : []))
    expect(edge).toEqual([])
    const huge = await run((i) => (i === 'mpop/IMG_2103.PNG' ? [{ what: 'account number', box: [0, 0, 1000, 1000] }] : []))
    expect(huge.map((r) => r.image)).toEqual(['mpop/IMG_2103.PNG'])
    expect(huge[0]!.diffs).toEqual([expect.stringContaining('too large')])
    const extra = await run((i) => (i === 'mpop/IMG_2109.jpg' ? [{ what: 'account number', box: [0, 140, 1000, 165] }] : defaultPrivate(i)))
    expect(extra.map((r) => r.image)).toEqual(['mpop/IMG_2109.jpg'])
    expect(extra[0]!.diffs).toEqual([expect.stringContaining('no account bar')])
  })

  test('compareRead: an unexecuted sheet must read empty; a guessed order column on the multi-day view fails', () => {
    expect(compareRead([], { ok: false, reason: 'empty', detail: 'no valid fills' })).toEqual([])
    expect(compareRead([], { ok: true, fills: [{ side: 'sell', ticker: 'SOXL', shares: 1, price: '1.0000' }] })).toHaveLength(1)
    const [row] = EXPECTED['mpop/IMG_2109.jpg']!.fills
    const guessed = { side: row!.side, ticker: row!.ticker, shares: row!.shares, price: row!.price, date: row!.date ?? undefined, orderType: '매수', orderTime: '22:00:25' }
    expect(compareRead([row!], { ok: true, fills: [guessed] })).toEqual([expect.stringContaining('orderTime: expected null')])
  })

  test('the hand-built samples are read exactly: no entry of resources/trade_images/expected.json under mpop/ is "at-least", and the table keeps the 12 of the old script', () => {
    const hand = Object.entries(EXPECTED).filter(([name]) => name.startsWith('mpop/'))
    expect(hand.map(([name]) => name)).toEqual([
      'mpop/IMG_2109.jpg', 'mpop/IMG_2103.PNG', 'mpop/IMG_2110.jpg', 'mpop/IMG_2111.jpg', 'mpop/IMG_2112.jpg', 'mpop/IMG_2113.jpg', 'mpop/IMG_2146.jpg',
      'mpop/stop/IMG_2140.jpg', 'mpop/stop/IMG_2141.jpg', 'mpop/stop/IMG_2142.jpg', 'mpop/stop/IMG_2143.jpg', 'mpop/stop/IMG_2144.jpg',
    ])
    expect(hand.every(([, e]) => e.mode === undefined && e.today === undefined)).toBe(true)
    expect(hand.map(([, e]) => e.fills.length)).toEqual([4, 3, 1, 1, 1, 1, 2, 0, 1, 1, 1, 1])
    expect(EXPECTED['mpop/IMG_2103.PNG']!.fills[1]).toEqual({ side: 'sell', ticker: 'SOXL', shares: 270, price: '65.5300', date: '2026-11-12', orderType: '정정(매도)', orderPrice: '65.0000', orderedShares: 270, orderTime: '04:53:49' })
  })

  describe('a pulled sample is read "at least these"', () => {
    const fill = (over: Partial<ReturnType<typeof anyFill>> = {}) => ({ ...anyFill(), ...over })
    const anyFill = () => ({ side: 'buy' as 'buy' | 'sell', ticker: 'SOXL', shares: 88, price: '56.0600', date: '2026-12-10' as string | null, orderType: '매수/LOC' as string | null, orderPrice: '56.1900' as string | null, orderedShares: 88 as number | null, orderTime: '21:44:34' as string | null })
    const raw = (f: ReturnType<typeof anyFill>) => ({ side: f.side, ticker: f.ticker, shares: f.shares, price: f.price, date: f.date ?? undefined, orderType: f.orderType ?? undefined, orderPrice: f.orderPrice ?? undefined, orderedShares: f.orderedShares ?? undefined, orderTime: f.orderTime ?? undefined })
    const ok = (...fills: ReturnType<typeof anyFill>[]) => ({ ok: true as const, fills: fills.map(raw) })

    test('compareRead at-least mode passes with extra fills and fails on a missing one', () => {
      const a = fill()
      const b = fill({ side: 'sell', shares: 44, price: '64.0700' })
      expect(compareRead([a], ok(a, b), 'at-least')).toEqual([])
      expect(compareRead([a, b], ok(b, a), 'at-least')).toEqual([])
      expect(compareRead([a, b], ok(a), 'at-least')).toEqual([expect.stringContaining('not read')])
      expect(compareRead([a], ok(fill({ shares: 99 })), 'at-least')).toEqual([expect.stringContaining('shares: expected 88, got 99')])
      expect(compareRead([a, a], ok(a), 'at-least')).toHaveLength(1)
      // the exact mode still fails on an extra fill
      expect(compareRead([a], ok(a, b))).toEqual([expect.stringContaining('expected 1 fill(s), got 2')])
    })

    test('a null field of an expected fill is not asserted; a stricter expected fill takes its fill first', () => {
      const loose = fill({ date: null, orderType: null, orderPrice: null, orderedShares: null, orderTime: null })
      const strict = fill({ orderTime: '21:44:34' })
      const read = fill({ date: '2026-12-09', orderTime: '09:00:00' })
      expect(compareRead([loose], ok(read), 'at-least')).toEqual([])
      expect(compareRead([loose, strict], ok(read, strict), 'at-least')).toEqual([])
      expect(compareRead([strict], ok(read), 'at-least')).toEqual([expect.stringContaining('orderTime')])
    })

    test('two expected fills that assert as many fields are matched as a whole: the first one does not take the only fill the second can have', () => {
      const e1 = fill({ orderType: null, orderPrice: null, orderedShares: null, orderTime: null })
      const e2 = fill({ date: null, orderType: null, orderPrice: null, orderedShares: null, orderTime: '21:44:34' })
      const r1 = fill({ orderTime: '21:44:34' })
      const r2 = fill({ orderTime: '09:00:00' })
      expect(compareRead([e1, e2], ok(r1, r2), 'at-least')).toEqual([])
      expect(compareRead([e2, e1], ok(r1, r2), 'at-least')).toEqual([])
      expect(compareRead([e1, e2, e1], ok(r1, r2), 'at-least')).toEqual([expect.stringContaining('not read')])
    })

    test('nothing expected passes a read that found nothing, and fails a read that failed', () => {
      expect(compareRead([], { ok: false, reason: 'empty', detail: 'no valid fills' }, 'at-least')).toEqual([])
      expect(compareRead([], ok(fill()), 'at-least')).toEqual([])
      expect(compareRead([], { ok: false, reason: 'http', detail: 'status 500' }, 'at-least')).toEqual([expect.stringContaining('http')])
      expect(compareRead([fill()], { ok: false, reason: 'empty', detail: 'no valid fills' }, 'at-least')).toEqual([expect.stringContaining('expected 1 fill(s)')])
    })

    test('checkSamples reads a pulled image with its own "today", ignores the account bar and still passes the extra fills', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'st-samples-'))
      try {
        mkdirSync(join(dir, 'samples'))
        const bytes = readFileSync(join(SAMPLES_DIR, 'mpop', 'IMG_2110.jpg'))
        writeFileSync(join(dir, 'samples', '12.jpg'), bytes)
        const expected: Record<string, ExpectedImage> = { 'samples/12.jpg': { note: 'pulled', mode: 'at-least', today: '2026-12-10', fills: [fill()] } }
        const prompts: string[] = []
        const fetchImpl = (async (_u: any, init?: RequestInit) => {
          const content = JSON.parse(String(init?.body)).messages[0].content as { type: string; text?: string }[]
          prompts.push(content.find((c) => c.type === 'text')!.text!)
          const fills = [raw(fill({ shares: 5, price: '1.0000' })), raw(fill())].map((f) => ({ ...f, shares: String(f.shares), orderedShares: String(f.orderedShares) }))
          return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills, private: [{ what: 'account number', box: [0, 100, 1000, 150] }] }) } }] }) }
        }) as unknown as typeof fetch
        const results = await checkSamples({ dir, cfg: CFG, timeoutMs: 5000, fetchImpl, expected })
        expect(results).toEqual([{ image: 'samples/12.jpg', pass: true, diffs: [] }])
        expect(prompts[0]).toContain('Today is 2026-12-10.')
        const missing = await checkSamples({ dir, cfg: CFG, timeoutMs: 5000, fetchImpl, expected: { 'samples/12.jpg': { ...expected['samples/12.jpg']!, fills: [fill({ shares: 7 })] } } })
        expect(missing[0]!.pass).toBe(false)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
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
