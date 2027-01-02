import { test, expect } from 'bun:test'
import { DomainError } from '@st/core'
import type { NewRunSplitAnswer, SplitEventRow } from '../src/domain/repo-types'
import { DAY, evidence, seen, splitEventSetup, type SplitEventRepos } from './split-events-repo-setup'
import { splitFindingCases } from './split-events-finding-cases'

/** The cases of the split event repository and of the answers written with it, run on the fake and on the database. `make` hands out the repositories. */
export function splitEventRepoCases(make: () => Promise<SplitEventRepos>) {
  const setup = () => splitEventSetup(make)

  splitFindingCases(setup)

  test('opens an event and pauses an active run with the cause split, in one write', async () => {
    const { repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    const e = await repo.open(w(runId))
    expect(e).toMatchObject({ found: 'recorded', was: 'active', openedAt: 1000, toldAt: null, closedAt: null, voidedIds: [] })
    expect(await repo.listForRun(runId)).toEqual([e])
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
  })

  test('the prices of a jump are read back as they were', async () => {
    const { repo, vrRun, runRow, w } = await setup()
    const runId = await vrRun()
    await repo.open(w(runId, { found: 'jump', numerator: null, denominator: null, seen }))
    expect((await repo.listForRun(runId))[0]!.seen).toEqual(seen)
    expect((await repo.listOpen()).filter((e) => e.runId === runId)).toEqual(await repo.listForRun(runId))
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
  })

  test('leaves the status and the cause of a run he paused himself', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    await repos.runRepo.updateStatus(runId, 'paused')
    expect(await repo.open(w(runId, { was: 'paused' }))).toMatchObject({ was: 'paused' })
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: null })
  })

  test('cancels the open MR rows of the day and keeps their ids', async () => {
    const { repos, repo, mrRun, w } = await setup()
    const runId = await mrRun()
    const order = { runId, tradeDate: DAY, kind: 'sell_loc' as const, bucketIdx: 0, limitPrice: 660_000n, shares: 30 }
    await repos.orderRepo.insertMany([
      { ...order, status: 'open' }, { ...order, status: 'open', kind: 'stop_sell' }, { ...order, status: 'filled' }, { ...order, status: 'open', tradeDate: '2027-02-09' },
    ])
    const [first, second, filled, older] = (await repos.orderRepo.listForRun(runId)).sort((a, b) => a.id - b.id)
    const e = await repo.open(w(runId, { voidMrDay: DAY }))
    expect([...e.voidedIds].sort((a, b) => a - b)).toEqual([first!.id, second!.id])
    const after = (await repos.orderRepo.listForRun(runId)).sort((a, b) => a.id - b.id).map((o) => [o.id, o.status, o.cancelReason])
    expect(after).toEqual([[first!.id, 'cancelled', 'split'], [second!.id, 'cancelled', 'split'], [filled!.id, 'filled', null], [older!.id, 'open', null]])
  })

  test('an open event found again changes found, ratio and seen only', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    await repos.orderRepo.insertMany([{ runId, tradeDate: DAY, kind: 'buy_loc', bucketIdx: 0, limitPrice: 612_000n, shares: 14, status: 'open' }])
    const first = await repo.open(w(runId, { found: 'due', voidMrDay: DAY }))
    await repo.setTold(runId, DAY, 1500)
    await repo.setOrdersWait(runId, DAY, true)
    // A write that was cut off left the run active: the next finding pauses it again.
    await repos.runRepo.updateStatus(runId, 'active')
    const again = await repo.open(w(runId, { found: 'recorded', seen, was: 'paused', hadFills: true, at: 2000, voidMrDay: DAY }))
    expect(again).toEqual({ ...first, found: 'recorded', seen, ordersWait: true })
    expect(await repo.listForRun(runId)).toEqual([again])
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
  })

  test('a closed event opens again with nothing told, asked or voided', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    await repos.orderRepo.insertMany([{ runId, tradeDate: DAY, kind: 'buy_loc', bucketIdx: 0, limitPrice: 612_000n, shares: 14, status: 'open' }])
    await repo.open(w(runId, { voidMrDay: DAY }))
    await repo.setTold(runId, DAY, 1500)
    await repo.setAsked(runId, DAY, 1500)
    await repo.setOrdersWait(runId, DAY, true)
    await repo.close(runId, DAY, { closedBy: 'answered', at: 1800, activate: true })
    const e = await repo.open(w(runId, { was: 'active', at: 2000 }))
    expect(e).toMatchObject({ openedAt: 2000, toldAt: null, askedAt: null, voidedIds: [], ordersWait: false, closedAt: null, closedBy: null })
    expect(await repo.listForRun(runId)).toEqual([e])
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
  })

  test('close activates a run the split paused and no other', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const split = await mrRun()
    const owner = await mrRun()
    await repo.open(w(split))
    await repos.runRepo.updateStatus(owner, 'paused')
    await repo.open(w(owner, { was: 'paused' }))
    expect(await repo.close(split, DAY, { closedBy: 'answered', at: 2000, activate: true })).toBe(true)
    expect(await repo.close(owner, DAY, { closedBy: 'answered', at: 2000, activate: true, found: 'removed' })).toBe(true)
    expect(await runRow(split)).toEqual({ status: 'active', pauseCause: null })
    expect(await runRow(owner)).toEqual({ status: 'paused', pauseCause: null })
    expect((await repo.listForRun(owner))[0]).toMatchObject({ closedAt: 2000, closedBy: 'answered', found: 'removed' })
    expect((await repo.listOpen()).filter((e) => e.runId === split || e.runId === owner)).toEqual([])
    expect(await repo.close(split, '2027-02-11', { closedBy: 'gone', at: 2000 })).toBe(false)
  })

  test('an event of an IB run writes its hold and pauses the run', async () => {
    const { repo, ibRun, runRow, w, holds } = await setup()
    const runId = await ibRun()
    await repo.open(w(runId, { found: 'jump', ibHold: { from: DAY, as: evidence } }))
    expect(await holds(runId)).toEqual([['split-suspected', DAY, null, 'premarket', 1_201_000n, 604_000n]])
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
    await repo.open(w(runId, { ibHold: 'to-owner' }))
    expect(await holds(runId)).toEqual([['owner', DAY, null, null, null, null]])
  })

  test('close ends the open IB holds on the given day', async () => {
    const { repos, repo, ibRun, runRow, w, holds } = await setup()
    const runId = await ibRun()
    await repos.ibHoldRepo.insert({ runId, fromDate: '2027-02-09', toDate: '2027-02-10', reason: 'no-data' })
    await repo.open(w(runId, { ibHold: { from: DAY, as: 'owner' } }))
    await repo.close(runId, DAY, { closedBy: 'answered', at: 2000, activate: true, ibHoldEndsOn: '2027-02-11' })
    expect((await holds(runId)).map((h) => h.slice(0, 3))).toEqual([['no-data', '2027-02-09', '2027-02-10'], ['owner', DAY, '2027-02-11']])
    expect(await runRow(runId)).toEqual({ status: 'active', pauseCause: null })
  })

  test('close on a closed event changes who closed it', async () => {
    const { repo, mrRun, w } = await setup()
    const runId = await mrRun()
    await repo.open(w(runId))
    await repo.close(runId, DAY, { closedBy: 'answered', at: 2000 })
    expect(await repo.close(runId, DAY, { closedBy: 'gone', at: 3000 })).toBe(true)
    expect((await repo.listForRun(runId))[0]).toMatchObject({ closedBy: 'gone', closedAt: 3000, found: 'recorded' })
  })

  test('a status he sets clears the cause', async () => {
    const { repos, repo, mrRun, vrRun, ibRun, runRow, w } = await setup()
    const [mr, many, vr, ib, cancelled] = [await mrRun(), await mrRun(), await vrRun(), await ibRun(), await ibRun()]
    for (const id of [mr, many, vr, ib, cancelled]) await repo.open(w(id))
    await repos.runRepo.updateStatus(mr, 'paused')
    await repos.runRepo.updateStatusMany([many], ['paused'], 'active')
    await repos.vrRunRepo.updateStatus(vr, 'closed')
    await repos.ibRunRepo.updateStatus(ib, 'active')
    await repos.ibDayCancelRepo.cancel({ runId: cancelled, tradeDate: DAY, by: { cause: 'pause' }, row: null, dayHoldTo: '2027-02-11', pause: 'owner' })
    expect(await runRow(mr)).toEqual({ status: 'paused', pauseCause: null })
    expect(await runRow(many)).toEqual({ status: 'active', pauseCause: null })
    expect(await runRow(vr)).toEqual({ status: 'closed', pauseCause: null })
    expect(await runRow(ib)).toEqual({ status: 'active', pauseCause: null })
    expect(await runRow(cancelled)).toEqual({ status: 'paused', pauseCause: null })
  })

  test('the line of a day is claimed once, and can be put back', async () => {
    const { repo, mrRun } = await setup()
    const runId = await mrRun()
    expect(await repo.claimPauseLine(runId, '2027-02-11')).toEqual({ claimed: true, before: null })
    expect(await repo.claimPauseLine(runId, '2027-02-11')).toEqual({ claimed: false, before: '2027-02-11' })
    await repo.restorePauseLine(runId, '2027-02-11', null)
    expect((await repo.claimPauseLine(runId, '2027-02-11')).claimed).toBe(true)
    expect(await repo.claimPauseLine(runId, '2027-02-12')).toEqual({ claimed: true, before: '2027-02-11' })
    // Putting back an earlier day leaves the claim of a later one.
    await repo.restorePauseLine(runId, '2027-02-11', null)
    expect((await repo.claimPauseLine(runId, '2027-02-12')).claimed).toBe(false)
  })

  test('put stores an open event of a paused run and its cause, and nothing else', async () => {
    const { repos, repo, ibRun, runRow, row, holds } = await setup()
    const runId = await ibRun()
    await repos.ibRunRepo.updateStatus(runId, 'paused')
    await repos.ibHoldRepo.insert({ runId, fromDate: DAY, toDate: null, reason: 'split-suspected', ...evidence })
    await repos.ibDayCancelRepo.put(runId, DAY, { cause: 'split', splitOn: DAY })
    const held = await holds(runId)
    expect(await repo.put(row(runId), 'split')).toBe(true)
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
    expect(await holds(runId)).toEqual(held)
    expect(await repos.ibDayCancelRepo.get(runId, DAY)).not.toBeNull()
    expect(await repo.put(row(runId, { toldAt: 2000 }), 'split')).toBe(false)
    expect(await repo.listForRun(runId)).toEqual([row(runId)])
  })

  test('put stores a closed event of an active run, which stays active with no cause', async () => {
    const { repo, mrRun, runRow, row } = await setup()
    const runId = await mrRun()
    const closed = row(runId, { found: 'recorded', numerator: 2, denominator: 1, seen: null, closedAt: 1000, closedBy: 'answered', voidedIds: [4, 5], hadFills: true })
    expect(await repo.put(closed)).toBe(true)
    expect(await repo.listForRun(runId)).toEqual([closed])
    expect((await repo.listOpen()).filter((e) => e.runId === runId)).toEqual([])
    expect(await runRow(runId)).toEqual({ status: 'active', pauseCause: null })
  })

  test('put with a cause leaves a run that is active alone', async () => {
    const { repo, mrRun, runRow, row } = await setup()
    const runId = await mrRun()
    expect(await repo.put(row(runId), 'split')).toBe(true)
    expect(await runRow(runId)).toEqual({ status: 'active', pauseCause: null })
    expect(await repo.listForRun(runId)).toHaveLength(1)
  })

  test('the days of a run are listed ascending', async () => {
    const { repo, mrRun, row } = await setup()
    const runId = await mrRun()
    await repo.put(row(runId, { effectiveOn: '2027-02-11' }))
    await repo.put(row(runId, { effectiveOn: '2027-02-09' }))
    expect((await repo.listForRun(runId)).map((e) => e.effectiveOn)).toEqual(['2027-02-09', '2027-02-11'])
  })

  const answer = (runId: number, over: Partial<NewRunSplitAnswer> = {}): NewRunSplitAnswer => ({
    runId, ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1, kind: 'none', sharesAfter: null, cashInLieuCents: 0, sharesBefore: 30,
    stateBefore: null, ...over,
  })
  const closes = { effectiveOn: DAY, closedBy: 'answered', at: 2000, activate: true } as const

  test('an answer, the closed event and the active run are one write', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    await repo.open(w(runId))
    const bad = { ...closes, closedBy: 'nope' as 'answered' }
    await expect(repos.runSplitRepo.insert(answer(runId), { closes: bad })).rejects.toThrow()
    expect(await repos.runSplitRepo.listForRun(runId)).toEqual([])
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
    const id = await repos.runSplitRepo.insert(answer(runId), { closes })
    expect((await repos.runSplitRepo.listForRun(runId)).map((a) => a.id)).toEqual([id])
    expect((await repo.listForRun(runId))[0]).toMatchObject({ closedBy: 'answered', closedAt: 2000 })
    expect(await runRow(runId)).toEqual({ status: 'active', pauseCause: null })
  })

  test('the close of an answer marks a waiting ladder when it says so, and leaves the mark alone when it does not', async () => {
    const { repos, repo, mrRun, w } = await setup()
    const [marked, unmarked] = [await mrRun(), await mrRun()]
    await repo.open(w(marked))
    await repo.open(w(unmarked))
    await repos.runSplitRepo.insert(answer(marked), { closes: { ...closes, ordersWait: true } })
    await repos.runSplitRepo.insert(answer(unmarked), { closes })
    expect([(await repo.listForRun(marked))[0]!.ordersWait, (await repo.listForRun(unmarked))[0]!.ordersWait]).toEqual([true, false])
  })

  test('an answer with a new state closes the event in the same write', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    await repo.open(w(runId))
    const state = { buckets: [], cashCents: 123, closed: [], ages: {} }
    await repos.runSplitRepo.insertWithState(answer(runId), state, () => null, { closes })
    expect((await repo.listForRun(runId))[0]).toMatchObject({ closedBy: 'answered' })
    expect(await runRow(runId)).toEqual({ status: 'active', pauseCause: null })
  })

  test('an answer that replaces another keeps one row of the day', async () => {
    const { repos, mrRun } = await setup()
    const runId = await mrRun()
    const old = await repos.runSplitRepo.insert(answer(runId))
    const edited = answer(runId, { kind: 'edited', sharesAfter: 60 })
    await expect(repos.runSplitRepo.insert(edited)).rejects.toThrow(DomainError)
    const id = await repos.runSplitRepo.insert(edited, { replaces: old })
    expect((await repos.runSplitRepo.listForRun(runId)).map((a) => [a.id, a.kind])).toEqual([[id, 'edited']])
  })

  test('a close that knows the ratio stores it; one without leaves the stored ratio', async () => {
    const { repo, mrRun, w } = await setup()
    const runId = await mrRun()
    const ratio = async () => (await repo.listForRun(runId)).map((e) => [e.numerator, e.denominator])
    await repo.open(w(runId, { found: 'jump', numerator: null, denominator: null }))
    await repo.close(runId, DAY, { closedBy: 'answered', at: 2000, found: 'recorded', numerator: 3, denominator: 2 })
    expect(await ratio()).toEqual([[3, 2]])
    await repo.close(runId, DAY, { closedBy: 'answered', at: 3000, numerator: null, denominator: null })
    expect(await ratio()).toEqual([[3, 2]])
  })

  test('taking a state answer back restores the state and the ledger in the same write, or nothing', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    await repo.open(w(runId))
    const answered = { buckets: [], cashCents: 123, closed: [], ages: {} }
    const lieu = (amountCents: number) => ({ runId, kind: 'split', amountCents, ref: '{}' })
    const id = await repos.runSplitRepo.insertWithState(answer(runId), answered, () => lieu(500), { closes })
    const stored = async () => ({
      cash: (await repos.bucketRepo.loadState(runId)).cashCents,
      ledger: (await repos.ledgerRepo.listForRun(runId)).map((l) => l.amountCents),
      answers: (await repos.runSplitRepo.listForRun(runId)).length,
      events: (await repo.listForRun(runId)).map((e) => e.closedBy),
    })
    const restore = { state: { ...answered, cashCents: 7 }, ledger: lieu(-500) }
    await expect(repos.runSplitRepo.remove(runId, id, w(runId, { found: 'nope' as 'recorded' }), restore)).rejects.toThrow()
    expect(await stored()).toEqual({ cash: 123, ledger: [500], answers: 1, events: ['answered'] })
    expect(await repos.runSplitRepo.remove(runId, id + 1000, w(runId, { at: 3000 }), restore)).toBe(false)
    expect(await stored()).toEqual({ cash: 123, ledger: [500], answers: 1, events: ['answered'] })
    expect(await repos.runSplitRepo.remove(runId, id, w(runId, { at: 3000 }), restore)).toBe(true)
    expect(await stored()).toEqual({ cash: 7, ledger: [500, -500], answers: 0, events: [null] })
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
  })

  test('taking an answer back opens the event again in the same write', async () => {
    const { repos, repo, mrRun, runRow, w } = await setup()
    const runId = await mrRun()
    await repo.open(w(runId))
    const id = await repos.runSplitRepo.insert(answer(runId), { closes })
    await expect(repos.runSplitRepo.remove(runId, id, w(runId, { found: 'nope' as 'recorded' }))).rejects.toThrow()
    expect(await repos.runSplitRepo.listForRun(runId)).toHaveLength(1)
    expect(await repos.runSplitRepo.remove(runId, id + 1000, w(runId, { at: 3000 }))).toBe(false)
    expect((await repo.listForRun(runId))[0]).toMatchObject({ closedBy: 'answered' })
    expect(await repos.runSplitRepo.remove(runId, id, w(runId, { at: 3000 }))).toBe(true)
    expect(await repos.runSplitRepo.listForRun(runId)).toEqual([])
    expect((await repo.listForRun(runId))[0]).toMatchObject({ openedAt: 3000, closedAt: null, closedBy: null })
    expect(await runRow(runId)).toEqual({ status: 'paused', pauseCause: 'split' })
  })
}
