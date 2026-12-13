/**
 * Reads every sample screenshot under `resources/trade_images/` (`mpop/`, its `stop/` folder and the pulled `samples/`) with the real vision extractor and
 * compares each read (its fills and, for the hand-built samples, its `private` account rows) with the expected table in `resources/trade_images/expected.json`
 * (`scripts/vision-samples-table.ts`): a hand-built sample must read exactly its fills, a pulled one at least them; prints a PASS/FAIL table and the diff of each FAIL
 * and exits 1 on any FAIL. It calls the vision endpoint, so it costs requests; it is not part of `bun test` or the smoke.
 *
 * Run from the repo ROOT:
 *
 *   VISION_BASE_URL=... VISION_MODEL=... VISION_API_KEY=... [VISION_TIMEOUT_SEC=60] bun scripts/check-vision-samples.ts [name-substring]
 *
 * An argument keeps only the images whose path contains it. The key is never printed.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { DEFAULT_VISION_TIMEOUT_SEC, MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '../packages/core/src/vision-timeout'
import { extractFills, MASK_MARGIN, type ExtractResult, type RawFill, type VisionConfig } from '../packages/ingest/src/extract'
import { readExpected, TRADE_IMAGES_DIR, type ExpectedAccount, type ExpectedFill, type ExpectedTable } from './vision-samples-table'

export const SAMPLES_DIR = TRADE_IMAGES_DIR
/** The 45-day window of `extractFills` keeps every sample date (2026-11-10 to 2026-11-23) when today is the last one. */
export const SAMPLES_TODAY = '2026-11-23'

export interface SampleResult { image: string; pass: boolean; diffs: string[] }

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }

export function listImages(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name))
      else if (MIME[e.name.split('.').pop()!.toLowerCase()]) out.push(relative(dir, join(d, e.name)))
    }
  }
  walk(dir)
  return out.sort()
}

const sortKey = (f: { date?: string; ticker: string; side: string; shares: number; price: string }) =>
  `${f.date ?? ''}|${f.ticker}|${f.side}|${f.shares}|${Number(f.price).toFixed(4)}`

const same = (a: string | number | undefined, b: string | number) => (a === undefined ? false : typeof b === 'number' && typeof a === 'string' ? Number(a) === b : String(a) === String(b))
const money = (a: string | undefined, b: string) => a !== undefined && Number(a) === Number(b)

/** The differences of one read fill from an expected one; `loose` (a pulled sample) leaves out every field the expected fill has as `null`. */
function diffFill(exp: ExpectedFill, got: RawFill, loose = false): string[] {
  const d: string[] = []
  const field = (name: string, want: unknown, have: unknown) => d.push(`${name}: expected ${JSON.stringify(want)}, got ${JSON.stringify(have)}`)
  const skip = (want: unknown) => loose && want === null
  if (!skip(exp.date) && got.date !== (exp.date ?? undefined)) field('date', exp.date, got.date)
  if (got.side !== exp.side) field('side', exp.side, got.side)
  if (got.ticker !== exp.ticker) field('ticker', exp.ticker, got.ticker)
  if (got.shares !== exp.shares) field('shares', exp.shares, got.shares)
  if (!money(got.price, exp.price)) field('price', exp.price, got.price)
  if (!skip(exp.orderType) && got.orderType !== (exp.orderType ?? undefined)) field('orderType', exp.orderType, got.orderType)
  if (!skip(exp.orderPrice) && (exp.orderPrice === null ? got.orderPrice !== undefined : !money(got.orderPrice, exp.orderPrice))) field('orderPrice', exp.orderPrice, got.orderPrice)
  if (!skip(exp.orderedShares) && (exp.orderedShares === null ? got.orderedShares !== undefined : got.orderedShares !== exp.orderedShares)) field('orderedShares', exp.orderedShares, got.orderedShares)
  if (!skip(exp.orderTime) && (exp.orderTime === null ? got.orderTime !== undefined : !same(got.orderTime, exp.orderTime))) field('orderTime', exp.orderTime, got.orderTime)
  return d
}

const keyOf = (f: ExpectedFill) => sortKey({ ...f, date: f.date ?? undefined })

/**
 * "At least these": every expected fill must be matched by a distinct fill of the read (a maximum matching, found by augmenting paths, so an expected
 * fill that asserts little never takes the only fill another one can have); other fills of the read are not looked at.
 */
function compareAtLeast(expected: readonly ExpectedFill[], read: ExtractResult): string[] {
  if (!read.ok) return expected.length === 0 && read.reason === 'empty' ? [] : [`expected ${expected.length} fill(s), got ${read.reason}: ${read.detail}`]
  const fits = expected.map((exp) => read.fills.map((g) => diffFill(exp, g, true).length === 0))
  const owner: number[] = read.fills.map(() => -1)
  const place = (e: number, seen: boolean[]): boolean => {
    for (let g = 0; g < read.fills.length; g++) {
      if (!fits[e]![g] || seen[g]) continue
      seen[g] = true
      if (owner[g] === -1 || place(owner[g]!, seen)) { owner[g] = e; return true }
    }
    return false
  }
  const out: string[] = []
  expected.forEach((exp, e) => {
    if (place(e, read.fills.map(() => false))) return
    const near = read.fills.filter((g) => g.ticker === exp.ticker && g.side === exp.side).map((g) => diffFill(exp, g, true)).sort((a, b) => a.length - b.length)[0]
    out.push(near ? `fill (${keyOf(exp)}) not read as expected: ${near.join('; ')}` : `fill (${keyOf(exp)}) not read`)
  })
  return out
}

/**
 * The differences between a read and the expected fills of an image; none means PASS. `exact` (the hand-built samples): the read gives these fills and no
 * other; `at-least` (the samples pulled from production): every expected fill is read, others may be.
 */
export function compareRead(expected: readonly ExpectedFill[], read: ExtractResult, mode: 'exact' | 'at-least' = 'exact'): string[] {
  if (mode === 'at-least') return compareAtLeast(expected, read)
  if (expected.length === 0) return !read.ok && read.reason === 'empty' ? [] : [`expected an empty read, got ${read.ok ? `${read.fills.length} fill(s)` : `${read.reason}: ${read.detail}`}`]
  if (!read.ok) return [`expected ${expected.length} fill(s), got ${read.reason}: ${read.detail}`]
  const want = [...expected].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))
  const have = [...read.fills].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
  const out: string[] = []
  if (want.length !== have.length) out.push(`expected ${want.length} fill(s), got ${have.length}`)
  for (let i = 0; i < Math.min(want.length, have.length); i++) {
    for (const line of diffFill(want[i]!, have[i]!)) out.push(`fill ${i + 1} (${keyOf(want[i]!)}) ${line}`)
  }
  return out
}

/** How far, in 1/1000 of the height, a band may reach beyond the expected account rows before it counts as too large (it would hide fills). */
const ACCOUNT_SLACK = 20

/**
 * The differences between the read's `private` boxes and the expected account rows. A box hides its rows plus `MASK_MARGIN` each side
 * (what `maskBands` blacks out): that union must cover `from`..`to` and stay within `ACCOUNT_SLACK` of it. A sample without account
 * rows expects no box; a read that gave no list at all fails an image that expects one.
 */
export function compareAccount(expected: ExpectedAccount | undefined, read: ExtractResult): string[] {
  const boxes = read.private ?? []
  if (!expected) return boxes.length === 0 ? [] : [`expected no account bar, got ${boxes.length} private box(es)`]
  const rows = new Set<number>()
  for (const b of boxes) for (let y = Math.ceil(b.box[1] - MASK_MARGIN); y <= Math.floor(b.box[3] + MASK_MARGIN); y++) rows.add(y)
  const got = boxes.length === 0 ? 'none' : boxes.map((b) => `${b.box[1]}..${b.box[3]}`).join(', ')
  for (let y = expected.from; y <= expected.to; y++) if (!rows.has(y)) return [`account bar: expected a band covering ${expected.from}..${expected.to} of 1000, got ${got}`]
  for (const y of rows) if (y < expected.from - ACCOUNT_SLACK || y > expected.to + ACCOUNT_SLACK) return [`account bar: the band is too large (it would hide more than ${expected.from - ACCOUNT_SLACK}..${expected.to + ACCOUNT_SLACK} of 1000), got ${got}`]
  return []
}

export interface CheckOptions { dir: string; cfg: VisionConfig; timeoutMs: number; only?: string; fetchImpl?: typeof fetch; /** The expected table; `resources/trade_images/expected.json` when absent. */ expected?: ExpectedTable }

export async function checkSamples(o: CheckOptions): Promise<SampleResult[]> {
  const images = listImages(o.dir)
  const EXPECTED = o.expected ?? readExpected()
  const names = [...new Set([...images, ...Object.keys(EXPECTED)])].sort().filter((n) => !o.only || n.includes(o.only))
  const results: SampleResult[] = []
  for (const image of names) {
    const expected = EXPECTED[image]
    if (!images.includes(image)) { results.push({ image, pass: false, diffs: ['the expected table names an image that is not on disk'] }); continue }
    if (!expected) { results.push({ image, pass: false, diffs: ['no entry in the expected table'] }); continue }
    const bytes = readFileSync(join(o.dir, image))
    const mime = MIME[image.split('.').pop()!.toLowerCase()]!
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), o.timeoutMs)
    const inner = o.fetchImpl ?? globalThis.fetch
    const signalled = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => inner(input, { ...init, signal: controller.signal })) as typeof fetch
    try {
      const atLeast = expected.mode === 'at-least'
      const read = await extractFills([{ base64: bytes.toString('base64'), mime }], { ...o.cfg, today: expected.today ?? o.cfg.today }, signalled)
      const diffs = [...compareRead(expected.fills, read, atLeast ? 'at-least' : 'exact'), ...(atLeast ? [] : compareAccount(expected.account, read))]
      results.push({ image, pass: diffs.length === 0, diffs })
    } finally {
      clearTimeout(timer)
    }
  }
  return results
}

export function renderResults(results: readonly SampleResult[]): string {
  const width = Math.max(5, ...results.map((r) => r.image.length))
  const lines = results.map((r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.image.padEnd(width)}${r.pass ? '' : `  ${r.diffs.length} difference(s)`}`)
  const failed = results.filter((r) => !r.pass)
  for (const r of failed) lines.push('', `${r.image}:`, ...r.diffs.map((d) => `  - ${d}`))
  lines.push('', `${results.length - failed.length}/${results.length} PASS`)
  return lines.join('\n')
}

/** The vision config of the environment, or the names of the variables that are missing or wrong. */
export function configFromEnv(env: Record<string, string | undefined>): { cfg: VisionConfig; timeoutMs: number } | { problems: string[] } {
  const problems: string[] = []
  for (const name of ['VISION_BASE_URL', 'VISION_MODEL', 'VISION_API_KEY']) if (!env[name]) problems.push(`${name} is not set`)
  const raw = env.VISION_TIMEOUT_SEC
  const sec = raw === undefined || raw === '' ? DEFAULT_VISION_TIMEOUT_SEC : Number(raw)
  if (!Number.isInteger(sec) || sec < MIN_VISION_TIMEOUT_SEC || sec > MAX_VISION_TIMEOUT_SEC) problems.push(`VISION_TIMEOUT_SEC must be a whole number from ${MIN_VISION_TIMEOUT_SEC} to ${MAX_VISION_TIMEOUT_SEC}`)
  if (problems.length > 0) return { problems }
  return {
    cfg: { baseUrl: env.VISION_BASE_URL!.replace(/\/+$/, ''), apiKey: env.VISION_API_KEY!, model: env.VISION_MODEL!, maxTokens: 4096, today: SAMPLES_TODAY },
    timeoutMs: sec * 1000,
  }
}

async function main(): Promise<number> {
  const got = configFromEnv(process.env)
  if ('problems' in got) {
    console.error(got.problems.join('\n'))
    return 2
  }
  const results = await checkSamples({ dir: SAMPLES_DIR, cfg: got.cfg, timeoutMs: got.timeoutMs, only: process.argv[2] })
  console.log(renderResults(results))
  return results.length > 0 && results.every((r) => r.pass) ? 0 : 1
}

if (import.meta.main) process.exit(await main())
