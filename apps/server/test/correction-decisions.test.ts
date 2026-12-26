import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { emptyState } from '@st/core'
import { ingestMrCapture, manualMrFill, type CaptureConflict, type FillBookingDeps } from '../src/domain/mr/booking'
import { applyMrCorrection, dismissMrCorrection } from '../src/domain/mr/corrections'
import { fakeRepos, silentNotifier } from './booking-fakes'
import { makeVisionRecordsFake } from './vision-records-fakes'

type BookedConflict = Extract<CaptureConflict, { matchedKind: 'booked' }>

const TODAY = '2026-11-15'
const idOf = (c: BookedConflict): number => { if (c.correction?.id == null) throw new Error('no correction'); return c.correction.id }
const sell44 = (price: string, fee?: string): RawFill => ({ side: 'sell', ticker: 'SOXL', shares: 44, price, ...(fee === undefined ? {} : { fee }), date: '2026-11-11' })

// A booked buy and a booked sell of 44 at 66.03 (fee 2.03) and a screenshot that reads it at 64.07: a conflict read and one open correction.
async function setup(name: string) {
  const records = makeVisionRecordsFake()
  const f = fakeRepos(records)
  const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
  const runId = await f.repos.runRepo.create({
    strategyKey: 'mean-reversion', ticker: 'SOXL', name, poolCents: 1_000_000, costPpm: 0,
    initialRunState: { buckets: emptyState(10).buckets, cashCents: 1_000_000, closed: [], ages: {} },
  })
  await manualMrFill(runId, { side: 'buy', shares: 44, price: '60.00', fee: '0.00', filledOn: '2026-11-10' }, deps)
  await manualMrFill(runId, { side: 'sell', shares: 44, price: '66.03', fee: '2.03', filledOn: '2026-11-11' }, deps)
  const take = (b64: string, fills: RawFill[], id: number) =>
    ingestMrCapture(runId, { base64: b64, mime: 'image/png' }, { ok: true, fills }, { ...deps, call: { id, positionOf: (x) => fills.indexOf(x) } }) as Promise<{ conflicts: BookedConflict[] }>
  return { f, records, deps, runId, take }
}

describe('an MR correction applied or dismissed writes a decision per conflict read that cites it', () => {
  test('an applied correction is confirmed, with the proposed values as final', async () => {
    const { f, records, deps, runId, take } = await setup('cd1')
    const out = await take('CD-1', [sell44('64.07', '2.03')], 1)
    const id = idOf(out.conflicts[0]!)
    expect(records.reads).toMatchObject([{ disposition: 'conflict', correctionId: id, price: parseUsd('64.07') }])
    await applyMrCorrection(id, deps)
    expect(records.decisions).toHaveLength(1)
    expect(records.decisions[0]).toMatchObject({
      readId: records.reads[0]!.id, captureId: f._stores.captures[0]!.id, runId, outcome: 'confirmed', feeOverridden: false,
      final: { side: 'sell', shares: 44, price: parseUsd('64.07'), filledOn: '2026-11-11', fee: 203, orderPrice: null },
    })
    expect(f._stores.corrections[0]!.status).toBe('applied')
  })

  test('a dismissed correction is rejected, with no final values', async () => {
    const { f, records, deps, runId, take } = await setup('cd2')
    const out = await take('CD-2', [sell44('64.07')], 1)
    await dismissMrCorrection(idOf(out.conflicts[0]!), deps)
    expect(records.decisions).toMatchObject([{ readId: records.reads[0]!.id, runId, outcome: 'rejected', final: null, feeOverridden: false }])
    expect(f._stores.corrections[0]!.status).toBe('dismissed')
  })

  test('several conflict reads sharing one correction each get a decision', async () => {
    const { records, deps, take } = await setup('cd3')
    const a = await take('CD-3A', [sell44('64.07')], 1)
    const b = await take('CD-3B', [sell44('64.07')], 2)
    const id = idOf(a.conflicts[0]!)
    expect(idOf(b.conflicts[0]!)).toBe(id)
    expect(records.reads.map((r) => r.correctionId)).toEqual([id, id])
    await applyMrCorrection(id, deps)
    expect(records.decisions.map((d) => [d.readId, d.outcome])).toEqual(records.reads.map((r) => [r.id, 'confirmed']))
  })

  test('a correction no read cites (one from before reads were recorded) is applied and dismissed with no decision', async () => {
    const { f, records, deps, runId } = await setup('cd4')
    const fill = f._stores.fills.find((x: any) => x.side === 'sell')!
    const mk = () => f.repos.correctionRepo.insert({
      runId, fillId: fill.id, captureId: null, side: 'sell', ticker: 'SOXL', bookedShares: 44, bookedFilledOn: '2026-11-11', bookedPrice: parseUsd('66.03'), bookedFee: 203, proposedPrice: parseUsd('64.07'), proposedFee: null,
    })
    await dismissMrCorrection(await mk(), deps)
    expect(records.decisions).toEqual([])
    await applyMrCorrection(await mk(), deps)
    expect(records.decisions).toEqual([])
  })

  test('a decision that cannot be written leaves the correction open', async () => {
    const { f, records, deps, take } = await setup('cd5')
    const out = await take('CD-5', [sell44('64.07')], 1)
    records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    await expect(dismissMrCorrection(idOf(out.conflicts[0]!), deps)).rejects.toThrow('decision-down')
    expect(f._stores.corrections[0]!.status).toBe('open')
  })

  test('deciding a correction twice writes the decision once', async () => {
    const { records, deps, take } = await setup('cd6')
    const out = await take('CD-6', [sell44('64.07')], 1)
    const id = idOf(out.conflicts[0]!)
    await dismissMrCorrection(id, deps)
    await expect(dismissMrCorrection(id, deps)).rejects.toMatchObject({ kind: 'correction-not-open' })
    expect(records.decisions).toHaveLength(1)
  })
})
