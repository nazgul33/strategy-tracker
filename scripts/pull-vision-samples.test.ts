import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs, pullSamples, PullError } from './pull-vision-samples'
import { readExpected, type ExpectedTable } from './vision-samples-table'
import { stripMetadata } from './vision-samples-strip'

const URL_SECRET = 'https://tracker.example.test:9443'
const PASSWORD = 'correct horse battery staple'
const TOKEN = 'tok-123'

const FILL = { side: 'buy' as const, ticker: 'SOXL', shares: 88, price: '56.06', date: '2026-12-10', orderType: '매수/LOC', orderPrice: '56.19', orderedShares: 88, orderTime: '21:44:34' }
const sample = (captureId: unknown, mime = 'image/jpeg', masked = true) => ({ captureId, mime, byteLen: 4, masked, markedAt: '2026-12-11 09:00:00', today: '2026-12-10', imageUrl: `/api/captures/${captureId}/image`, fills: [FILL] })

/** A fake server behind `fetch`: the password logs in, the token lists the samples and serves their images (the bytes are the id repeated). */
function fakeServer(samples: unknown[], over: { login?: number; image?: (id: number) => Uint8Array } = {}) {
  const seen: { method: string; url: string }[] = []
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(input)
    seen.push({ method: init?.method ?? 'GET', url })
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url === `${URL_SECRET}/api/login`) {
      const body = JSON.parse(String(init?.body))
      return body.password === PASSWORD && !over.login ? reply(200, { token: TOKEN }) : reply(over.login ?? 401, { error: 'invalid password' })
    }
    if ((init?.headers as Record<string, string> | undefined)?.Authorization !== `Bearer ${TOKEN}`) return reply(401, { error: 'unauthorized' })
    if (url === `${URL_SECRET}/api/vision-samples`) return reply(200, { samples })
    const m = /\/api\/captures\/(\d+)\/image$/.exec(url)
    if (m) return new Response(Buffer.from((over.image ?? ((id: number) => new Uint8Array([id, id, id, 7])))(Number(m[1]))), { status: 200, headers: { 'content-type': 'image/jpeg' } })
    return reply(404, { error: 'not-found' })
  }) as unknown as typeof fetch
  return { fetchImpl, seen }
}

let dir: string
let expectedFile: string
let lines: string[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'st-pull-'))
  expectedFile = join(dir, 'expected.json')
  lines = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = (server: ReturnType<typeof fakeServer>, skip: number[] = []) =>
  pullSamples({ baseUrl: URL_SECRET, password: PASSWORD, skip: new Set(skip), dir, expectedFile, fetchImpl: server.fetchImpl, log: (l) => lines.push(l) })

describe('pull-vision-samples', () => {
  test('pull writes the image and appends expected.json, skips --skip ids, prints no secret', async () => {
    const existing: ExpectedTable = { 'mpop/IMG_1.jpg': { note: 'hand-built', fills: [] } }
    writeFileSync(expectedFile, `${JSON.stringify(existing, null, 2)}\n`)
    const server = fakeServer([sample(7), sample(8, 'image/png'), sample(9)])
    const result = await run(server, [8])
    expect(result).toEqual({ pulled: ['samples/7.jpg', 'samples/9.jpg'], present: [], skipped: [8] })
    expect([...readFileSync(join(dir, 'samples', '7.jpg'))]).toEqual([7, 7, 7, 7])
    expect(existsSync(join(dir, 'samples', '8.png'))).toBe(false)
    const table = readExpected(expectedFile)
    expect(Object.keys(table)).toEqual(['mpop/IMG_1.jpg', 'samples/7.jpg', 'samples/9.jpg'])
    expect(table['samples/7.jpg']).toEqual({ note: 'pulled from capture 7, marked 2026-12-11', mode: 'at-least', today: '2026-12-10', fills: [FILL] })
    expect(table['mpop/IMG_1.jpg']).toEqual(existing['mpop/IMG_1.jpg']!)
    // Nothing the server holds is changed: only logins and reads.
    expect(server.seen.filter((r) => r.method !== 'GET').map((r) => r.url)).toEqual([`${URL_SECRET}/api/login`])
    const out = [...lines, readFileSync(expectedFile, 'utf8')].join('\n')
    for (const secret of [URL_SECRET, 'tracker.example', PASSWORD, TOKEN, '9443']) expect(out).not.toContain(secret)
    expect(lines.join('\n')).toContain('samples/7.jpg')
  })

  test('a sample already in the repository (its file or its entry) is not downloaded again', async () => {
    mkdirSync(join(dir, 'samples'))
    writeFileSync(join(dir, 'samples', '7.jpg'), 'mine')
    writeFileSync(expectedFile, `${JSON.stringify({ 'samples/9.jpg': { note: 'n', mode: 'at-least', fills: [FILL] } }, null, 2)}\n`)
    const server = fakeServer([sample(7), sample(9), sample(10)])
    const result = await run(server)
    expect(result).toEqual({ pulled: ['samples/10.jpg'], present: ['samples/7.jpg', 'samples/9.jpg'], skipped: [] })
    expect(readFileSync(join(dir, 'samples', '7.jpg'), 'utf8')).toBe('mine')
    expect(server.seen.filter((r) => r.url.endsWith('/image')).map((r) => r.url)).toEqual([`${URL_SECRET}/api/captures/10/image`])
  })

  test('nothing to pull changes no file, even without an expected.json yet', async () => {
    const result = await run(fakeServer([]))
    expect(result).toEqual({ pulled: [], present: [], skipped: [] })
    expect(existsSync(expectedFile)).toBe(false)
    expect(lines.join('\n')).toContain('No marked samples')
  })

  test('a failure names what failed and never the address or the password', async () => {
    const message = async (go: () => Promise<unknown>) => { try { await go(); return '' } catch (e) { expect(e).toBeInstanceOf(PullError); return (e as Error).message } }
    const wrong = await message(() => pullSamples({ baseUrl: URL_SECRET, password: 'nope', skip: new Set(), dir, expectedFile, fetchImpl: fakeServer([]).fetchImpl, log: () => {} }))
    const down = await message(() => pullSamples({
      baseUrl: URL_SECRET, password: PASSWORD, skip: new Set(), dir, expectedFile, log: () => {},
      fetchImpl: (async () => { throw new Error(`Unable to connect to ${URL_SECRET}: refused`) }) as unknown as typeof fetch,
    }))
    const broken = await message(() => run(fakeServer([], { login: 500 })))
    expect([wrong, down, broken]).toEqual(['login failed (HTTP 401): check APP_PASSWORD', 'could not reach the server: check SAMPLES_SERVER_URL', 'login failed (HTTP 500): check APP_PASSWORD'])
    for (const m of [wrong, down, broken]) for (const secret of [URL_SECRET, 'tracker.example', PASSWORD]) expect(m).not.toContain(secret)
  })

  test('a failed download leaves no entry and no half file for that sample', async () => {
    const server = fakeServer([sample(7), sample(8)])
    const inner = server.fetchImpl
    const failing = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      String(input).endsWith('/8/image') ? new Response('{}', { status: 404 }) : inner(input, init)) as unknown as typeof fetch
    await expect(pullSamples({ baseUrl: URL_SECRET, password: PASSWORD, skip: new Set(), dir, expectedFile, fetchImpl: failing, log: (l) => lines.push(l) })).rejects.toThrow('could not download the image of capture 8 (HTTP 404)')
    expect(existsSync(join(dir, 'samples', '8.jpg'))).toBe(false)
    // What was pulled before the failure is kept, with its entry, so a second run goes on from there.
    expect(Object.keys(readExpected(expectedFile))).toEqual(['samples/7.jpg'])
  })

  test('a sample whose id or fills are not what the server sends is skipped with a line, and nothing is written outside samples/', async () => {
    const bad = [sample('../../x'), sample(0), sample(1.5), sample(-3), sample('7'), { ...sample(11), fills: [{ ...FILL, shares: '88' }] }, { ...sample(12), fills: [{ ...FILL, side: 'hold' }] }, { ...sample(13), today: 'yesterday' }, { ...sample(14), mime: 5 }, null, { ...sample(15), fills: 'all' }]
    const server = fakeServer([...bad, sample(16)])
    const result = await run(server)
    expect(result.pulled).toEqual(['samples/16.jpg'])
    expect(lines.filter((l) => l.startsWith('skipped a sample')).length).toBe(bad.length)
    expect(server.seen.filter((r) => r.url.endsWith('/image')).map((r) => r.url)).toEqual([`${URL_SECRET}/api/captures/16/image`])
    expect(existsSync(join(dir, '..', 'x.jpg'))).toBe(false)
    expect(Object.keys(readExpected(expectedFile))).toEqual(['samples/16.jpg'])
  })

  test('an unmasked sample is flagged for a look at the picture; a masked one is not', async () => {
    await run(fakeServer([sample(7, 'image/jpeg', false), sample(9)]))
    expect(lines.filter((l) => l.includes('not masked: check the picture'))).toEqual(['samples/7.jpg: not masked: check the picture'])
  })

  test('the hidden data of a pulled picture is taken out; a type that is not checked, or a picture that does not parse, is said so', async () => {
    const real = new Uint8Array(readFileSync(join(import.meta.dir, '..', 'resources', 'trade_images', 'mpop', 'IMG_2110.jpg')))
    const base = stripMetadata(real, 'image/jpeg').bytes
    const comment = new Uint8Array([0xff, 0xfe, 0, 7, 104, 101, 108, 108, 111])
    const dirty = new Uint8Array([...base.subarray(0, 2), ...comment, ...base.subarray(2)])
    await run(fakeServer([sample(7), sample(8, 'image/webp'), sample(9)], { image: (id) => (id === 7 ? dirty : new Uint8Array([id, 1, 2, 3])) }))
    expect(Buffer.from(readFileSync(join(dir, 'samples', '7.jpg'))).equals(Buffer.from(base))).toBe(true)
    expect(lines).toContain('samples/7.jpg: removed hidden data from the picture')
    expect(lines).toContain('samples/8.webp: hidden data not checked for this type: check the picture')
    expect(lines).toContain('samples/9.jpg: hidden data could not be checked: check the picture')
  })

  test('http to a host that is not this computer is warned about, without naming the address; https and a loopback address are not', async () => {
    const attempt = async (baseUrl: string) => {
      lines = []
      await pullSamples({ baseUrl, password: PASSWORD, skip: new Set(), dir, expectedFile, log: (l) => lines.push(l), fetchImpl: (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch }).catch(() => {})
      return lines.filter((l) => l.startsWith('warning'))
    }
    expect(await attempt('http://tracker.example.test:9443')).toEqual(['warning: SAMPLES_SERVER_URL is not https: the password crosses the network in clear'])
    for (const ok of ['https://tracker.example.test', 'http://127.0.0.1:8080', 'http://localhost:8080', 'http://[::1]:8080']) expect(await attempt(ok)).toEqual([])
    expect(lines.join('\n')).not.toContain('tracker.example')
  })

  test('a step that fails says which, without a path, the address or the password', async () => {
    const message = async (go: () => Promise<unknown>) => { try { await go(); return '' } catch (e) { expect(e).toBeInstanceOf(PullError); return (e as Error).message } }
    writeFileSync(expectedFile, '{ not json')
    const unreadable = await message(() => run(fakeServer([sample(7)])))
    rmSync(expectedFile)
    writeFileSync(join(dir, 'samples'), 'a file where the folder should be')
    const unwritable = await message(() => run(fakeServer([sample(7)])))
    expect([unreadable, unwritable]).toEqual(['could not read the expected table', 'could not write the image of capture 7'])
    for (const m of [unreadable, unwritable]) for (const secret of [dir, 'expected.json', URL_SECRET, PASSWORD]) expect(m).not.toContain(secret)
  })

  test('parseArgs reads --skip <id> and --skip=<id>, any number, and refuses the rest', () => {
    expect(parseArgs(['--skip', '7', '--skip=9'])).toEqual({ skip: new Set([7, 9]) })
    expect(parseArgs([])).toEqual({ skip: new Set() })
    for (const bad of [['--skip'], ['--skip', 'x'], ['--skip', '0'], ['--other'], ['7']]) expect(parseArgs(bad)).toEqual({ error: expect.any(String) })
  })
})
