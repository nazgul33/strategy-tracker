import { test, expect } from 'bun:test'
import { DAY, evidence, type splitEventSetup } from './split-events-repo-setup'

/** The cases of what a later finding does to a stored event, part of `splitEventRepoCases`. */
export function splitFindingCases(setup: () => ReturnType<typeof splitEventSetup>) {
  test('a ratio where there was none asks again', async () => {
    const { repo, mrRun, w } = await setup()
    const runId = await mrRun()
    const noRatio = { numerator: null, denominator: null }
    await repo.open(w(runId, { found: 'due', ...noRatio }))
    await repo.setAsked(runId, DAY, 2000)
    expect((await repo.open(w(runId, { found: 'due', ...noRatio }))).askedAt).toBe(2000)
    expect((await repo.open(w(runId))).askedAt).toBeNull()
    await repo.setAsked(runId, DAY, 3000)
    expect((await repo.open(w(runId))).askedAt).toBe(3000)
    expect((await repo.open(w(runId, { numerator: 3 }))).askedAt).toBeNull()
  })

  test('moves an open event to another day', async () => {
    const { repo, mrRun, w } = await setup()
    const runId = await mrRun()
    await repo.open(w(runId, { found: 'due', effectiveOn: '2027-02-09' }))
    await repo.setTold(runId, '2027-02-09', 1500)
    const moved = await repo.open(w(runId, { at: 2000, movesFrom: '2027-02-09' }))
    expect(moved).toMatchObject({ effectiveOn: DAY, found: 'recorded', openedAt: 1000, toldAt: 1500 })
    expect(await repo.listForRun(runId)).toEqual([moved])
  })

  test('a finding without a ratio leaves the stored one, and the question stands', async () => {
    const { repo, mrRun, w } = await setup()
    const runId = await mrRun()
    await repo.open(w(runId))
    await repo.setAsked(runId, DAY, 2000)
    const asked = { numerator: 2, denominator: 1, askedAt: 2000 }
    expect(await repo.open(w(runId, { found: 'due', numerator: null, denominator: null }))).toMatchObject({ found: 'due', ...asked })
    expect(await repo.open(w(runId))).toMatchObject(asked)
    expect((await repo.listForRun(runId))[0]).toMatchObject(asked)
  })

  test('a move onto an open row keeps the voided ids of both', async () => {
    const { repos, repo, mrRun, w } = await setup()
    const runId = await mrRun()
    const order = { runId, kind: 'buy_loc' as const, bucketIdx: 0, limitPrice: 612_000n, shares: 14, status: 'open' as const }
    await repos.orderRepo.insertMany([{ ...order, tradeDate: '2027-02-09' }, { ...order, tradeDate: DAY }])
    const ids = (await repos.orderRepo.listForRun(runId)).map((o) => o.id).sort((a, b) => a - b)
    await repo.open(w(runId, { effectiveOn: '2027-02-09', voidMrDay: '2027-02-09' }))
    await repo.open(w(runId, { voidMrDay: DAY }))
    const moved = await repo.open(w(runId, { movesFrom: '2027-02-09' }))
    expect([...moved.voidedIds].sort((a, b) => a - b)).toEqual(ids)
    expect(await repo.listForRun(runId)).toEqual([moved])
  })

  test('a move onto an open row with a ratio keeps that ratio, and whether it was asked', async () => {
    const { repo, mrRun, w } = await setup()
    const none = { found: 'due' as const, numerator: null, denominator: null }
    for (const askedThere of [2000, null]) {
      const runId = await mrRun()
      await repo.open(w(runId, { ...none, effectiveOn: '2027-02-09' }))
      await repo.setAsked(runId, '2027-02-09', 1500)
      await repo.open(w(runId))
      await repo.setAsked(runId, DAY, askedThere)
      const moved = await repo.open(w(runId, { ...none, movesFrom: '2027-02-09' }))
      expect(moved).toMatchObject({ effectiveOn: DAY, numerator: 2, denominator: 1, askedAt: askedThere })
      expect(await repo.listForRun(runId)).toEqual([moved])
    }
  })

  test('a write that pauses an active run clears what was told and asked of the event, and no other write does', async () => {
    const { repos, repo, mrRun, w } = await setup()
    const runId = await mrRun()
    const marks = (e: { toldAt: number | null; askedAt: number | null }) => [e.toldAt, e.askedAt]
    await repo.open(w(runId))
    await repo.setTold(runId, DAY, 1500)
    await repo.setAsked(runId, DAY, 1600)
    expect(marks(await repo.open(w(runId)))).toEqual([1500, 1600])
    await repos.runRepo.updateStatus(runId, 'active')
    const again = await repo.open(w(runId))
    expect(marks(again)).toEqual([null, null])
    expect(await repo.listForRun(runId)).toEqual([again])
  })

  test('a suspicion that becomes the record ends beside a hold of his own, and no second one opens', async () => {
    const { repos, repo, ibRun, w, holds } = await setup()
    const runId = await ibRun()
    await repos.ibRunRepo.updateStatus(runId, 'paused', null)
    await repos.ibHoldRepo.insert({ runId, fromDate: '2027-02-09', toDate: null, reason: 'owner' })
    await repo.open(w(runId, { found: 'jump', was: 'paused', ibHold: { from: DAY, as: evidence } }))
    await repo.open(w(runId, { was: 'paused', ibHold: 'to-owner' }))
    expect((await holds(runId)).map((h) => h.slice(0, 3))).toEqual([['owner', '2027-02-09', null], ['split-suspected', DAY, DAY]])
    expect((await repos.ibRunRepo.get(runId))!.holdReason).toBeNull()
  })
}
