import { describe, test, expect } from 'bun:test'
import { fillBody } from './ib-assumed-http-fixture'
import { seededRun } from './ib-closed-as-of-fixture'
import { A_DAY, A_NEXT, C, LATER, MON_AM, SAT_AM, closedAtC, refusedAfter } from './ib-closed-writes-fixture'

const AFTER = refusedAfter(C)
const buyOn = (day: string) => fillBody('buy', 1, '31', day)

describe('a closed run: typed fills', () => {
  test('a fill dated C answers 201; one dated 2026-12-10 answers 422 { error: "ib-run-closed-after", closedOn: "2026-12-09" } and stored() is unchanged', async () => {
    const s = await closedAtC()
    await s.mark(A_DAY)
    await s.mark(A_NEXT)
    const before = s.stored()
    expect(await s.addFill(buyOn(LATER))).toEqual(AFTER)
    expect(s.stored()).toEqual(before)
    expect((await s.addFill(buyOn(C))).status).toBe(201)
  })

  test('an edit moving a fill to 2026-12-10 answers 422 with closedOn; a delete answers 204', async () => {
    const s = await closedAtC()
    await s.mark(A_DAY)
    await s.mark(A_NEXT)
    const { id } = (await s.addFill(buyOn(C))).body
    const before = s.stored()
    expect(await s.editFill(id, buyOn(LATER))).toEqual(AFTER)
    expect(s.stored()).toEqual(before)
    expect((await s.editFill(id, fillBody('buy', 2, '31', C))).status).toBe(204)
    expect((await s.deleteFill(id)).status).toBe(204)
  })

  test('a run closed on Saturday 2026-12-12: a fill dated Monday 2026-12-14 answers 422 with closedOn 2026-12-12', async () => {
    const s = await seededRun(SAT_AM)
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'closed' })).status).toBe(200)
    s.setNow(MON_AM)
    const before = s.stored()
    expect(await s.addFill(buyOn('2026-12-14'))).toEqual(refusedAfter('2026-12-12'))
    expect(s.stored()).toEqual(before)
  })
})

describe('a closed run: settles and split answers', () => {
  test('"Filled as assumed" through C and "Edit and book" of C answer as today; the Undo of that settle answers 200', async () => {
    const s = await closedAtC()
    const settled = await s.settle(C)
    expect(settled.status).toBe(200)
    expect(settled.body.days.map((d: { date: string }) => d.date)).toEqual([A_DAY, A_NEXT, C])
    expect((await s.req('DELETE', `/api/ib/runs/${s.runId}/settles/${s.f.ib.settles.at(-1)!.id}`)).status).toBe(200)
    expect(s.marks()).toEqual([])
    expect((await s.settleByHand(A_DAY, [])).status).toBe(201)
    expect((await s.settleByHand(A_NEXT, [])).status).toBe(201)
    expect((await s.settleByHand(C, [])).status).toBe(201)
    expect(await s.settleByHand(LATER, [])).toEqual(AFTER)
  })

  test('a split answer dated C answers 201 and its take-back 204; a split answer dated 2026-12-10 answers 422 with closedOn', async () => {
    const s = await closedAtC([C])
    await s.mark(A_DAY)
    await s.mark(A_NEXT)
    const before = s.stored()
    expect(await s.addCorrection({ kind: 'split', effectiveOn: LATER })).toEqual(AFTER)
    expect(await s.addCorrection({ kind: 'none', effectiveOn: LATER })).toEqual(AFTER)
    expect(s.stored()).toEqual(before)
    const answered = await s.addCorrection({ kind: 'split', effectiveOn: C })
    expect(answered.status).toBe(201)
    expect((await s.removeCorrection(answered.body.id)).status).toBe(204)
    expect(s.stored()).toEqual(before)
  })

  test('an answer dated after C stored before 0042 (seeded): its take-back answers 422 ib-run-closed-after, not ib-cycle-closed; nothing removed', async () => {
    const s = await closedAtC()
    const id = await s.f.repos.ibCorrectionRepo.insert({
      runId: s.runId, kind: 'split', effectiveOn: LATER, ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null,
    })
    const before = s.stored()
    expect(before.corrections).toHaveLength(1)
    expect(await s.removeCorrection(id)).toEqual(AFTER)
    expect(s.stored()).toEqual(before)
  })
})
