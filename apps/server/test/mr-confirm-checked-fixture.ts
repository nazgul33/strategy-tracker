import { emptyState, type ISODate } from '@st/core'
import type { ExtractResult, RawFill } from '@st/ingest'
import { ingestMrCapture, manualMrFill, type PendingFillRow } from '../src/domain/mr/booking'
import type { CorrectionRow } from '../src/domain/mr/correction-types'
import { confirmCheckedMr, type MrPressDeps } from '../src/domain/mr/confirm-checked'
import { mrRunGroups } from '../src/domain/mr/pending-view'
import type { PressBody, PressGroup, PressResult, TakeTick } from '../src/domain/pending-press'
import type { NewCaptureRead } from '../src/domain/vision-records-types'
import { fakeRepos, recordingNotifier } from './booking-fakes'
import { seedRead } from './read-seed'
import { makeVisionRecordsFake } from './vision-records-fakes'

export const D: ISODate = '2026-11-10'
/** The ticks of a group by group key: left keys to take (a bare key, or a tick with a bucket pick), right keys to delete, left keys whose screenshot to keep. */
export type Ticks = Record<string, { take?: (string | TakeTick)[]; delete?: string[]; keep?: string[] }>

/** An MR run of an empty 10-bucket book (cost 0, so the automatic fee is 0) with the press on top, over the fakes whose `inTransaction` restores a refused day. */
export async function pressSetup(name = 'press') {
  const records = makeVisionRecordsFake()
  const f = fakeRepos(records)
  const rec = recordingNotifier()
  const deps: MrPressDeps = { repos: f.repos, today: D, notify: rec.notify, inTransaction: f.inTransaction, defaultCostPpm: 700 }
  const runId = await f.repos.runRepo.create({
    strategyKey: 'mean-reversion', ticker: 'AAPL', name, poolCents: 10_000_000, costPpm: 0, initialRunState: { ...emptyState(10), cashCents: 10_000_000 },
  })
  const run = async () => (await f.repos.runRepo.get(runId))!
  const groups = async (days?: readonly string[]) => mrRunGroups(await run(), deps, days)

  /** A booked fill through the booking path (so the books and the ledger follow); the id of the new fill. */
  const book = async (side: 'buy' | 'sell', shares: number, price: string, over: { bucketIdx?: number; filledOn?: ISODate; fee?: string } = {}): Promise<number> => {
    await manualMrFill(runId, { side, shares, price, fee: over.fee ?? '0.00', filledOn: over.filledOn ?? D, ...(over.bucketIdx !== undefined ? { bucketIdx: over.bucketIdx } : {}) }, deps)
    return f._stores.fills.at(-1)!.id
  }
  /** A waiting row with the read vision gave it (no screenshot); `read` overrides the read's own fields. */
  const row = async (over: Record<string, unknown> = {}, read: Partial<NewCaptureRead> | null = {}): Promise<number> => {
    const id = await f.repos.pendingRepo.insert({
      runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 10, price: 1_000_000n, fee: null, filledOn: D, status: 'pending', ...over,
    } as Parameters<typeof f.repos.pendingRepo.insert>[0])
    if (read !== null) {
      const stored = (await f.repos.pendingRepo.get(id))!
      await seedRead(records.captureReadRepo, 'mr', id, { side: stored.side, shares: stored.shares, price: stored.price, filledOn: stored.filledOn, captureId: stored.captureId, ...read })
    }
    return id
  }
  let call = 100
  /** A screenshot of `fills` taken in as the intake does (its reads, its image and its rows); the ids of the rows it made waiting and its capture id. */
  const shot = async (fills: RawFill[], tag: string): Promise<{ ids: number[]; captureId: number }> => {
    const id = ++call
    const png = { base64: Buffer.from(`shot-${tag}`).toString('base64'), mime: 'image/png' }
    const ext: ExtractResult = { ok: true, fills }
    const out = await ingestMrCapture(runId, png, ext, { ...deps, call: { id, positionOf: (x) => fills.indexOf(x) } }) as { pending?: PendingFillRow[] }
    return { ids: (out.pending ?? []).map((p) => p.id), captureId: f._stores.captures.at(-1)!.id }
  }
  const correction = (fillId: number, over: Partial<CorrectionRow> = {}) => {
    const fill = f._stores.fills.find((x) => x.id === fillId)!
    return f.repos.correctionRepo.insert({
      runId, fillId, captureId: null, side: fill.side, ticker: fill.ticker, bookedShares: fill.shares, bookedFilledOn: fill.filledOn, bookedPrice: fill.price, bookedFee: fill.fee,
      proposedPrice: fill.price + 10_000n, proposedFee: fill.fee, ...over,
    })
  }

  /** The press body of the view as it stands: every group with a tick or a `same` line, with the ticks given. */
  const bodyOf = async (ticks: Ticks): Promise<PressBody> => {
    const sent = (await groups()).filter((g) => ticks[g.key] !== undefined || g.lines.some((l) => l.kind === 'same'))
    return {
      groups: sent.map((g): PressGroup => ({
        day: g.day, side: g.side, version: g.version, settle: null,
        take: (ticks[g.key]?.take ?? []).map((t) => (typeof t === 'string' ? { key: t } : t)), delete: ticks[g.key]?.delete ?? [], keep: ticks[g.key]?.keep ?? [],
      })),
      accept: null,
    }
  }
  const pressBody = (body: PressBody): Promise<PressResult> => confirmCheckedMr(runId, body, deps)
  const press = async (ticks: Ticks): Promise<PressResult> => pressBody(await bodyOf(ticks))
  const fills = () => f.repos.fillRepo.listForRun(runId)
  const keyOf = async (key: string, day = D) => (await groups([day])).flatMap((g) => g.lines).find((l) => l.left?.key === key || l.right?.key === key)!
  /** Everything a press writes, as one comparable value. */
  const books = async () => JSON.parse(JSON.stringify({
    run: await f.repos.runRepo.get(runId), fills: f._stores.fills, ledger: f._stores.ledger, orders: f._stores.orders, pending: f._stores.pending,
    corrections: f._stores.corrections, decisions: f._stores.records.decisions, images: f._stores.captureImages.map((i) => ({ ...i, bytes: String(i.bytes) })),
  }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)))

  return { records, f, rec, deps, runId, run, groups, book, row, shot, correction, bodyOf, pressBody, press, fills, keyOf, books }
}
export type PressFixture = Awaited<ReturnType<typeof pressSetup>>
