import { describe, expect, spyOn, test } from 'bun:test'
import { acceptEnd, endsBody } from './ib-accept-end'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { addRun, books, detail, DAY, enter, remove, TUE_AM } from './ib-owner-split-fixture'
import { answer, answerDays, days, merge, OWNER_ON, ownerEntry, paired, PROVIDER_ON, provider, sell } from './ib-split-merge-fixture'

const ok = { status: 204, body: null }
const planOf = async (s: Awaited<ReturnType<typeof paired>>['s'], id: number) => (await detail(s, id)).plan

describe('the merge route: POST /api/ib/runs/:id/splits/:ownerOn/merge', () => {
  test('merge: 204, every run\'s answers moved, the owner\'s row gone, plans unblocked; a second press 409 ib-split-no-pair', async () => {
    const { s, id } = await paired()
    const other = await addRun(s, 10, 'other')
    await answer(s, other)
    for (const runId of [id, other]) expect(await planOf(s, runId)).toMatchObject({ blocked: 'split-merge', splitBlock: { kind: 'merge' } })

    expect(await merge(s, id)).toEqual(ok)

    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
    for (const runId of [id, other]) {
      expect(answerDays(s, runId)).toEqual([PROVIDER_ON])
      expect(await planOf(s, runId)).toMatchObject({ splitBlock: null })
      expect((await planOf(s, runId)).blocked).not.toBe('split-merge')
    }
    expect((await books(s, id)).shares).toBe(20)
    expect(await merge(s, id)).toEqual({ status: 409, body: { error: 'ib-split-no-pair' } })
  })

  test('apart: 204, kept_apart set, both splits count, the owner can still remove his row while no run answered it', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await addRun(s, 10)
    await seedClose(s, 'TQQQ', '2026-12-07', 900_000n)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
    await provider(s)
    expect(await planOf(s, id)).toMatchObject({ blocked: 'split-merge' })

    expect(await merge(s, id, { action: 'apart' })).toEqual(ok)

    expect(s.f.priceSplits.map((r) => [r.effectiveOn, r.source, r.keptApart ?? false])).toEqual([[OWNER_ON, 'owner', true], [PROVIDER_ON, 'provider', false]])
    expect(await planOf(s, id)).toMatchObject({ splitBlock: null })
    expect((await planOf(s, id)).blocked).not.toBe('split-merge')
    expect((await books(s, id)).shares).toBe(40)
    expect(await merge(s, id, { action: 'apart' })).toEqual({ status: 409, body: { error: 'ib-split-no-pair' } })
    expect(await merge(s, id)).toEqual({ status: 409, body: { error: 'ib-split-no-pair' } })

    expect(await remove(s, id, OWNER_ON)).toEqual(ok)
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
    expect((await books(s, id)).shares).toBe(20)
  })

  test('404 for a bad date, a day with no split near it and an unknown run', async () => {
    const { s, id } = await paired()
    const notFound = { status: 404, body: { error: 'not found' } }
    for (const day of ['2026-02-30', 'abc', '2026-11-02', '2026-12-16']) expect(await merge(s, id, { action: 'merge' }, day)).toEqual(notFound)
    expect(await merge(s, 9999)).toEqual(notFound)
    expect(await merge(s, 'x' as never)).toEqual(notFound)
    expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])
  })

  test('an action other than merge or apart: 422 invalid-body, nothing written', async () => {
    const { s, id } = await paired()
    for (const body of [{ action: 'both' }, { action: 1 }, {}]) expect(await merge(s, id, body)).toEqual({ status: 422, body: { error: 'invalid-body' } })
    expect(await s.req('POST', `/api/ib/runs/${id}/splits/${OWNER_ON}/merge`)).toEqual({ status: 422, body: { error: 'invalid-body' } })
    expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])
  })

  test('the pressing run\'s own refusal keeps its code and nothing is written', async () => {
    const { s, id } = await paired()
    // 40 shares with both splits counted, 20 after the merge: a sale of 30 is only possible with the double count
    await sell(s, id, 30)
    expect(await merge(s, id)).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
    expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])
    expect(answerDays(s, id)).toEqual([OWNER_ON])
  })

  test('its cycle end asks 409 ib-cycle-ends, writes nothing, and merges with acceptCycleEnd, which stores the closing', async () => {
    const { s, id } = await paired()
    await sell(s, id, 20)
    expect(await merge(s, id)).toEqual({ status: 409, body: endsBody('2026-12-08', 1, []) })
    expect([days(s), answerDays(s, id), s.f.ib.settles]).toEqual([[[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']], [OWNER_ON], []])

    expect(await acceptEnd((a) => merge(s, id, { action: 'merge', ...a }))).toEqual(ok)

    expect([days(s), answerDays(s, id)]).toEqual([[[PROVIDER_ON, 'provider']], [PROVIDER_ON]])
    expect(s.f.ib.settles.map((r) => [r.runId, r.how, r.endedCycle])).toEqual([[id, 'close', true]])
  })

  // Changed under fix 2: the pressing run's date check is on the dates its merge writes; with nothing to move it has none.
  test('a run whose answer to the owner\'s day is before its cycle has nothing to move: 204, the owner\'s row is deleted, the answer stays', async () => {
    const { s, id } = await paired()
    startCycleOn(s, id, '2026-12-04')
    expect(await merge(s, id)).toEqual(ok)
    expect([days(s), answerDays(s, id)]).toEqual([[[PROVIDER_ON, 'provider']], [OWNER_ON]])
  })

  test('a move that would date the pressing run\'s answer before its first cycle is ib-before-start, nothing written', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, OWNER_ON)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: PROVIDER_ON, numerator: 2, denominator: 1 })
    await answer(s, id, PROVIDER_ON)
    await provider(s, '2026-12-02')
    expect(await merge(s, id, { action: 'merge' }, PROVIDER_ON)).toEqual({ status: 422, body: { error: 'ib-before-start' } })
    expect(days(s)).toEqual([[PROVIDER_ON, 'owner'], ['2026-12-02', 'provider']])
    expect(answerDays(s, id)).toEqual([PROVIDER_ON])
  })

  test('another run broken by the merge: 422 ib-split-in-use with the run; another run whose cycle would end: 422 ib-split-ends-other-run', async () => {
    const { s, id } = await paired()
    const other = await addRun(s, 10, 'other')
    // no answer of its own: it counts both splits (40 shares) now and 20 after the merge
    await sell(s, other, 30)
    expect(await merge(s, id)).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [other] } })
    s.f.ib.fills.splice(s.f.ib.fills.findIndex((f) => f.runId === other && f.side === 'sell'), 1)
    // with an answer of its own to the owner's day the sale of 20 shares leaves 20 now (both splits counted) and none after the merge
    await answer(s, other)
    await sell(s, other, 20)
    expect(await merge(s, id)).toEqual({ status: 422, body: { error: 'ib-split-ends-other-run', runs: [other] } })
    expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])
    expect(answerDays(s, id)).toEqual([OWNER_ON])
    // a closed run is not read
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null, '2026-12-02')
    expect(await merge(s, id)).toEqual(ok)
  })

  test.each(['active', 'closed'] as const)('another %s run whose answer the merge would date before its own latest cycle counts as broken: ib-split-in-use with the run, nothing moved, the owner\'s row kept', async (status) => {
    const s = await ibSetup(TUE_AM)
    const id = await addRun(s, 10, 'a')
    const other = await newIbRun(s, { name: 'late', splits: 20, costPpm: 0 })
    startCycleOn(s, other, OWNER_ON)
    // the owner's split is the later day and the provider's reports it two days before it
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: PROVIDER_ON, numerator: 2, denominator: 1 })
    await provider(s, '2026-12-02')
    await answer(s, other, PROVIDER_ON)
    if (status === 'closed') await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null, '2026-12-02')
    expect(await merge(s, id, { action: 'merge' }, PROVIDER_ON)).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [other] } })
    expect(days(s)).toEqual([[PROVIDER_ON, 'owner'], ['2026-12-02', 'provider']])
    expect(answerDays(s, other)).toEqual([PROVIDER_ON])
  })

  test('a run with answers on both days: 409 ib-split-merge-conflict with the run, nothing written', async () => {
    const { s, id } = await paired()
    const other = await addRun(s, 10, 'other')
    await answer(s, other, OWNER_ON, 'none')
    await answer(s, other, PROVIDER_ON, 'none')
    expect(await merge(s, id)).toEqual({ status: 409, body: { error: 'ib-split-merge-conflict', runs: [other] } })
    expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])
    expect(answerDays(s, other)).toEqual([OWNER_ON, PROVIDER_ON])
  })

  test('a held run the provider\'s day explains is released by the merge', async () => {
    const { s, id } = await paired()
    const held = await addRun(s, 10, 'held')
    await s.f.repos.ibRunRepo.updateStatus(held, 'paused', 'split-suspected')
    await s.f.repos.ibHoldRepo.insert({ runId: held, fromDate: '2026-12-07', toDate: null, reason: 'split-suspected', splitTrigger: 'closes', priceBefore: 900_000n, priceAfter: 450_000n })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(await merge(s, id)).toEqual(ok)
      expect(log.mock.calls.map((c) => c[1])).toEqual([{ runId: held, splitOn: PROVIDER_ON }])
    } finally {
      log.mockRestore()
    }
    expect([s.f.ib.runs.find((r) => r.id === held)!.status, s.f.ib.holds.find((h) => h.runId === held)!.toDate]).toEqual(['active', DAY])
  })
})

describe('after a merge that leaves an answer an ended cycle stands on', () => {
  test('an owner\'s entry for that day with another ratio and replaceAnswer is ib-end-morning-closed, nothing written', async () => {
    const s = await ibSetup(TUE_AM)
    for (const day of ['2026-12-01', '2026-12-02', OWNER_ON, PROVIDER_ON, '2026-12-07']) await seedClose(s, 'TQQQ', day, 900_000n)
    const id = await addRun(s, 3, 'one')
    await seedIbFill(s, id, 'sell', 2, 950_000n, '2026-12-02')
    // 1 share left and a 1-for-2 split: the answer takes the last share, cycle 1 ends on the split's day and cycle 2 starts on it
    const reverse = { effectiveOn: OWNER_ON, ratioNum: 1, ratioDen: 2 }
    expect((await acceptEnd((a) => enter(s, id, { ...reverse, ...a }))).status).toBe(201)
    expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, startDate: OWNER_ON })
    await provider(s, PROVIDER_ON, 1, 2)
    const answerId = s.f.ib.corrections.find((c) => c.runId === id)!.id

    expect(await merge(s, id)).toEqual(ok)

    // the answer the ended cycle stands on stays, the owner's row is gone
    expect([days(s), answerDays(s, id)]).toEqual([[[PROVIDER_ON, 'provider']], [OWNER_ON]])
    const before = [days(s), s.f.ib.corrections.map((c) => [c.id, c.effectiveOn, c.kind])]
    expect(await enter(s, id, { ...ownerEntry, ratioNum: 3, ratioDen: 2, replaceAnswer: answerId })).toEqual({ status: 422, body: { error: 'ib-end-morning-closed' } })
    expect([days(s), s.f.ib.corrections.map((c) => [c.id, c.effectiveOn, c.kind])]).toEqual(before)
  })
})
