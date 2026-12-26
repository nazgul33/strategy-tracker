import { emptyState } from '@st/core'
import type { ExtractResult, RawFill } from '@st/ingest'
import { ingestMrCapture, type FillBookingDeps, type PendingFillRow } from '../src/domain/mr/booking'
import type { IntakeCall } from '../src/domain/capture-reads'
import { fakeRepos, silentNotifier } from './booking-fakes'
import { makeVisionRecordsFake } from './vision-records-fakes'

export const TODAY = '2026-11-06'
export const PNG = { base64: Buffer.from('fake-png-bytes').toString('base64'), mime: 'image/png' }

/** `count` buys of one screenshot (shares 1, 2, ... at 10.00, 11.00, ...), each with a fee of 0.05, taken in with a call so its reads are recorded. */
export const buys = (count: number): RawFill[] =>
  Array.from({ length: count }, (_, i) => ({ side: 'buy' as const, ticker: 'AAPL', shares: 1 + i, price: `${10 + i}.00`, fee: '0.05', date: '2026-11-04' }))

/** A run holding no bucket, one screenshot of `fills` taken in (its reads recorded in the fake records) and the rows it made waiting. */
export async function setup(fills: RawFill[] | number, name = 'mr') {
  const list = typeof fills === 'number' ? buys(fills) : fills
  const records = makeVisionRecordsFake()
  const f = fakeRepos(records)
  const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
  const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name, poolCents: 10_000_000, costPpm: 100, initialRunState: emptyState(6) })
  const ext: ExtractResult = { ok: true, fills: list }
  const call: IntakeCall = { id: 1, positionOf: (x) => list.indexOf(x) }
  const out = await ingestMrCapture(runId, PNG, ext, { ...deps, call }) as { pending: PendingFillRow[] }
  return { f, records, deps, runId, ids: out.pending.map((p) => p.id), captureId: out.pending[0]!.captureId! }
}

/** The decisions written so far, oldest first. */
export const decisionsOf = (records: ReturnType<typeof makeVisionRecordsFake>) => [...records.decisions].sort((a, b) => a.id - b.id)
