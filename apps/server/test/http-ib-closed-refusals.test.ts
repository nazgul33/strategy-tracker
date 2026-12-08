import { describe, expect, test } from 'bun:test'
import { A_NEXT, C, closedAtC, type ClosedAtC } from './ib-closed-writes-fixture'
import { closeRun, seededRun } from './ib-closed-as-of-fixture'
import { addRun, enter, remove } from './ib-owner-split-fixture'
import { merge, OWNER_ON, PAIR, provider } from './ib-split-merge-fixture'

const CLOSED = { status: 409, body: { error: 'ib-run-closed' } }
const cash = { kind: 'cash', amountCents: 500, note: 'deposit' }

const settingsOf = async (s: ClosedAtC) => {
  const { run } = (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
  return { ...run.settings, costPpm: run.costPpm }
}
const snapshot = (s: ClosedAtC) => structuredClone({ ...s.stored(), runs: s.f.ib.runs, reverseChanges: s.f.ib.reverseChanges })
const post = (s: ClosedAtC, path: string, body: unknown) => s.req('POST', `/api/ib/runs/${s.runId}${path}`, body)

describe('a closed run takes no cash, settings or owner\'s split change (409 ib-run-closed)', () => {
  test('a cash correction answers 409 ib-run-closed and writes nothing', async () => {
    const s = await closedAtC()
    const before = snapshot(s)
    expect(await s.addCorrection(cash)).toEqual(CLOSED)
    expect(snapshot(s)).toEqual(before)
  })

  test('a cash correction on a closed run answers 409 whatever date it would be given: clock on the close date, and clock after it', async () => {
    const onC = await seededRun()
    await closeRun(onC)
    expect(await onC.addCorrection(cash)).toEqual(CLOSED)
    expect(onC.f.ib.corrections).toEqual([])
    const after = await closedAtC()
    expect(await after.addCorrection({ ...cash, effectiveOn: '2026-12-11' })).toEqual(CLOSED)
    expect(after.f.ib.corrections).toEqual([])
  })

  test('a settings save answers 409 ib-run-closed and changes neither the run nor the cycle', async () => {
    const s = await closedAtC()
    const body = { ...(await settingsOf(s)), splits: 30, reverseAboveTenths: 150 }
    const before = snapshot(s)
    expect(await post(s, '/settings', body)).toEqual(CLOSED)
    expect(await post(s, '/settings', { ...body, reverseFrom: 'now' })).toEqual(CLOSED)
    expect(snapshot(s)).toEqual(before)
  })

  test('an owner\'s split entered from the closed run answers 409 ib-run-closed; nothing recorded', async () => {
    const s = await closedAtC()
    await addRun(s, 10, 'sibling')
    const before = snapshot(s)
    for (const effectiveOn of [A_NEXT, C, '2026-12-11']) expect(await enter(s, s.runId, { effectiveOn, ratioNum: 3, ratioDen: 2 })).toEqual(CLOSED)
    expect(snapshot(s)).toEqual(before)
  })

  test('removing an owner\'s split from the closed run answers 409 ib-run-closed; the split stays', async () => {
    const s = await closedAtC()
    await addRun(s, 10, 'sibling')
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: A_NEXT, numerator: 3, denominator: 2 })
    const before = snapshot(s)
    expect(await remove(s, s.runId, A_NEXT)).toEqual(CLOSED)
    expect(snapshot(s)).toEqual(before)
    expect(s.f.priceSplits.map((r) => [r.effectiveOn, r.source])).toContainEqual([A_NEXT, 'owner'])
  })

  test('merge and apart pressed from the closed run answer 409 ib-run-closed; the pair stays', async () => {
    const s = await closedAtC()
    await addRun(s, 10, 'sibling')
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: PAIR.ownerOn, numerator: 2, denominator: 1 })
    await provider(s, PAIR.providerOn)
    const before = snapshot(s)
    const days = () => s.f.priceSplits.map((r) => [r.effectiveOn, r.source, r.keptApart ?? false])
    const pair = days()
    expect(await merge(s, s.runId, { action: 'merge' }, OWNER_ON)).toEqual(CLOSED)
    expect(await merge(s, s.runId, { action: 'apart' }, OWNER_ON)).toEqual(CLOSED)
    expect(days()).toEqual(pair)
    expect(snapshot(s)).toEqual(before)
  })

  test('the detail of a closed run has cashAdjustable false', async () => {
    const s = await closedAtC()
    expect((await s.detail()).cashAdjustable).toBe(false)
  })
})
