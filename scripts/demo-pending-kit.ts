/**
 * The shared plumbing of the pending demo (scripts/demo-pending.ts): the refusals, the days, the checks, the context the stories share, `upload`
 * (a story image through the real capture route while the fake vision endpoint knows its answer) and the readers of the pending view.
 */
import type { ISODate } from '../packages/calendar/src/index'
import { prevTradingDay } from '../packages/calendar/src/index'
import { formatUsd } from '../packages/core/src/money'
import type { getDb } from '../apps/server/src/db/client'
import type { getRepos } from '../apps/server/src/db/repos'
import type { HttpDeps } from '../apps/server/src/http/app'
import { etTime, todayEt } from '../apps/server/src/domain/ny-time'
import { orderDay as orderDayOf, sessionCloseOf } from '../apps/server/src/domain/ib/order-day'
import type { VisionFill } from './e2e-ctx'
import { imageHash, renderStoryImage, type Story, type StoryImage, type VisionAnswer } from './demo-pending-vision'

export const PARENT_URL = 'mysql://root:test@127.0.0.1:3307/'
export const DEMO_PASSWORD = 'demo'
export const DEMO_SECRET = 'demo-session-secret'

/** A refusal to start: its message is the whole report. */
export class Refusal extends Error {}
export const fail = (message: string): never => { throw new Refusal(message) }

/** A database name of the demo: `st_demo_` and then lower-case letters, digits and underscores only. */
export function parseDbName(name: string): string {
  if (!/^st_demo_[a-z0-9_]+$/.test(name)) fail(`refusing the database name '${name}': it must start with st_demo_ (letters, digits and underscores only); nothing was touched`)
  return name
}

// ---- the days ---------------------------------------------------------------------------------------------------------------------------
/** The order day of an instant (New York) and `P(n)`, the n-th trading day before it: P(0) is the order day itself. */
export function dayHelpers(instant: Date): { today: ISODate; orderDay: ISODate; P: (n: number) => ISODate } {
  const today = todayEt(instant)
  const orderDay = orderDayOf({ today, time: etTime(instant), at: Math.floor(instant.getTime() / 1000) })
  const P = (n: number): ISODate => {
    let d: ISODate = orderDay
    for (let i = 0; i < n; i++) d = prevTradingDay(d)
    return d
  }
  return { today, orderDay, P }
}

/**
 * The days a story's sample screenshots are moved onto, newest first. They are not the days of the stories (P(1) and P(2)): a sample
 * uploaded in the browser would add rows to a story's group and spoil what it shows. IB's is P(3), the quiet day of DEMOK, which the view shows once a row waits on it.
 */
export function storyDays(story: Story, P: (n: number) => ISODate): ISODate[] {
  switch (story) {
    case 'vr': return [P(3), P(4)]
    case 'ib': return [P(3)]
    case 'mr': return [P(3), P(4)]
  }
}

// ---- the checks -------------------------------------------------------------------------------------------------------------------------
const checks: string[] = []
export function check(cond: unknown, label: string): void {
  if (!cond) throw new Error(`DEMO CHECK FAILED: ${label}`)
  checks.push(label)
  console.log(`  ok  ${label}`)
}
export const checkCount = (): number => checks.length

// ---- the context the stories share ------------------------------------------------------------------------------------------------------
export interface Demo {
  db: Awaited<ReturnType<typeof getDb>>
  repos: ReturnType<typeof getRepos>
  /** An /api request as the logged-in owner. */
  req: (method: string, path: string, body?: unknown) => Promise<Response>
  /** The answers of the story images by hash, which the fake vision endpoint reads. */
  answers: Map<string, VisionAnswer>
  /** `app.request` for the capture route: a multipart form as the owner. */
  postForm: (path: string, form: FormData) => Promise<Response>
  /** The day the app's clock says it is, the order day of the build and `P(n)`. */
  today: ISODate
  orderDay: ISODate
  P: (n: number) => ISODate
  at: Date
  /** The in-process app's deps: the IB kits move its clock for a story and put it back. */
  http: HttpDeps
}
export interface Made { id: number; name: string; ticker: string; label: string; look: string }

// ---- story images and uploads -------------------------------------------------------------------------------------------------------------
const lineOf = (f: VisionFill): string =>
  `${f.date ?? 'no date'}  ${f.side} ${f.shares} ${f.ticker} @ ${f.price}${f.orderPrice ? `  order ${f.orderPrice}` : ''}${f.orderTime ? `  at ${f.orderTime}` : ''}${f.fee ? `  fee ${f.fee}` : ''}`

/** A story image: a rendered picture of the fills, its answer the fills themselves. The name is in the picture, so no two uploads are one screenshot. */
export async function storyImage(name: string, fills: VisionFill[], accountShown = false): Promise<StoryImage> {
  return { name, bytes: await renderStoryImage(name, fills.map(lineOf)), answer: { fills, accountShown } }
}

/** POST /api/captures for a run: the fake vision endpoint reads the image's answer. Answers the events of the route. */
export async function upload(d: Demo, runId: number, image: StoryImage): Promise<any[]> {
  d.answers.set(await imageHash(image.bytes), image.answer)
  const form = new FormData()
  form.append('image', new File([image.bytes as BlobPart], `${image.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`, { type: 'image/png' }))
  form.append('runId', String(runId))
  const res = await d.postForm('/api/captures', form)
  check(res.status === 200, `upload ${image.name} -> 200 (got ${res.status})`)
  return ((await res.json()) as { events: any[] }).events
}

// ---- the pending view -------------------------------------------------------------------------------------------------------------------
export interface WireSide {
  key: string; side: 'buy' | 'sell'; filledOn: string; orderPrice: string | null; shares: number; price: string | null; fee: number | null; shot: number | null
  source: string | null; handOnly: string | null; disabled: string | null; edited: boolean; tags: { t: string; [k: string]: unknown }[]
  /** MR: a right side's 0-based bucket and `notAlone` (ticks only with its left side), a left row's bucket choices. */
  bucket?: number | null; notAlone?: 'not-last' | null
  pick?: { needsBucket: boolean; held: { index: number; shares: number }[]; mergeable: { index: number; shares: number }[]; empty: number[] }
}
export interface WireLine { kind: 'same' | 'update' | 'differs' | 'new' | 'booked-only'; left: WireSide | null; right: WireSide | null; note: { kind?: string; [k: string]: unknown } | null }
/** An IB assumed day's head: the stored prices, the flag, and what "Nothing filled" does (`byNew`: New ticks it). */
export interface WireAssumedHead {
  close: string | null; high: string | null; flag: string | null; notCountedYet: boolean; nothing: { handOnly: string | null; byNew: boolean }
}
export interface WireGroup {
  key: string; runId: number; day: string; side: 'buy' | 'sell' | null; version: string
  shots: { ordinal: number; captureId: number; rows: number }[]; lines: WireLine[]; why: unknown[]
  assumed?: WireAssumedHead | null
}

/** GET of a strategy's pending view (`/vr/runs/:id/pending/view`): the groups, oldest day first. */
export async function view(d: Demo, path: string): Promise<WireGroup[]> {
  const res = await d.req('GET', path)
  if (res.status !== 200) throw new Error(`GET /api${path} -> ${res.status}`)
  return ((await res.json()) as { groups: WireGroup[] }).groups
}

/** How many lines of each kind a group has. */
export function viewKinds(g: WireGroup): Record<string, number> {
  const n: Record<string, number> = { same: 0, update: 0, differs: 0, new: 0, 'booked-only': 0 }
  for (const l of g.lines) n[l.kind] = (n[l.kind] ?? 0) + 1
  return n
}

const sideText = (x: WireSide | null): string => {
  if (!x) return '-'
  const tags = x.tags.map((t) => (t.t === 'mark' ? `mark:${String(t.kind)}` : t.t)).join('/')
  return `${x.key}${x.bucket == null ? '' : ` (bucket ${x.bucket + 1})`} ${x.shares} @ ${x.price === null ? '-' : formatUsd(BigInt(x.price))}${x.orderPrice ? ` (order ${formatUsd(BigInt(x.orderPrice))})` : ''}${x.fee === null ? '' : ` fee ${x.fee}c`}${x.handOnly ? ` hand-only:${x.handOnly}` : ''}${x.disabled ? ` greyed:${x.disabled}` : ''}${x.notAlone ? ` not-alone:${x.notAlone}` : ''}${tags ? ` [${tags}]` : ''}`
}

/** What the page will show for a group: a header and one line per line: left side, kind, right side. */
export const describeGroup = (g: WireGroup): string[] => [
  `  ${g.key}: ${kindsText(g)}; ${g.shots.length} screenshot${g.shots.length === 1 ? '' : 's'} (${g.shots.map((s) => s.rows).join(', ')} rows)`,
  ...g.lines.map((l) => `    ${l.kind.padEnd(12)}${sideText(l.left)}  |  ${sideText(l.right)}`),
]

/** The kinds as text, in the order of the checks: `same 3, update 2, differs 1, booked-only 1, new 26`. */
export const kindsText = (g: WireGroup): string => {
  const n = viewKinds(g)
  return (['same', 'update', 'differs', 'booked-only', 'new'] as const).map((k) => `${k} ${n[k]}`).join(', ')
}

/** When the data of a build for `orderDay` stop being today's: the session close of that day in New York, when the order day moves on. */
export const staysRightUntil = (orderDay: ISODate): string => `${orderDay} ${sessionCloseOf(orderDay)} New York`
