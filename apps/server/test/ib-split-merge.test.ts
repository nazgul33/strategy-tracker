import { describe, expect, spyOn, test } from 'bun:test'
import type { IbParts } from '../src/domain/ib/load'
import { autoMergeSplit } from '../src/domain/ib/split-merge-run'
import { bookedNothingBetween } from '../src/domain/ib/split-merge'
import { makeIbSplitMerge } from '../src/wire/ib-split-merge'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { addRun, TUE_AM } from './ib-owner-split-fixture'
import { answer, answerDays, days, depsOf, OWNER_ON, PAIR, paired, PROVIDER_ON, provider, sell, SPLIT } from './ib-split-merge-fixture'
import { addIbRun, ibFill } from './ib-day-fixture'
import { ctxOf } from './recorded-ctx'

describe('bookedNothingBetween', () => {
  const pair = { ownerOn: '2026-12-03', providerOn: '2026-12-05', ratioNum: 2, ratioDen: 1 }
  const cycle = (id: number, startDate: string, openFillId: number) => ({ id, seq: id, startDate, openFillId })
  const parts = (over: Record<string, unknown> = {}) => ({ cycles: [cycle(1, '2026-12-01', 0)], fills: [], corrections: [], settled: [], ...over }) as unknown as IbParts
  const fill = (id: number, filledOn: string) => ({ id, filledOn })
  const corr = (id: number, kind: string, effectiveOn: string) => ({ id, kind, effectiveOn })

  test('a fill from the earlier day through the day before the later one says no; the days around it say yes', () => {
    for (const day of ['2026-12-03', '2026-12-04']) expect(bookedNothingBetween(parts({ fills: [fill(1, day)] }), pair)).toBe(false)
    for (const day of ['2026-12-02', '2026-12-05', '2026-12-08']) expect(bookedNothingBetween(parts({ fills: [fill(1, day)] }), pair)).toBe(true)
    expect(bookedNothingBetween(parts({ fills: [fill(1, '2026-12-04')] }), { ...pair, ownerOn: '2026-12-05', providerOn: '2026-12-03' })).toBe(false)
  })

  test('a correction from the earlier day through the later one says no, but for the run\'s answer to the owner\'s day', () => {
    for (const day of ['2026-12-04', '2026-12-05']) expect(bookedNothingBetween(parts({ corrections: [corr(1, 'manual', day)] }), pair)).toBe(false)
    expect(bookedNothingBetween(parts({ corrections: [corr(1, 'cash', '2026-12-04')] }), pair)).toBe(false)
    expect(bookedNothingBetween(parts({ corrections: [corr(1, 'manual', '2026-12-02'), corr(2, 'none', '2026-12-08')] }), pair)).toBe(true)
    for (const kind of ['split', 'none', 'manual']) expect(bookedNothingBetween(parts({ corrections: [corr(1, kind, '2026-12-03')] }), pair)).toBe(true)
    // an answer to the provider's day is a correction between the days
    expect(bookedNothingBetween(parts({ corrections: [corr(1, 'none', '2026-12-05')] }), pair)).toBe(false)
  })

  test('a settle mark with no fill says yes; so does a run with no cycle', () => {
    expect(bookedNothingBetween(parts({ settled: [{ tradeDate: '2026-12-04', how: 'manual' }] }), pair)).toBe(true)
    expect(bookedNothingBetween(parts({ cycles: [] }), pair)).toBe(true)
  })

  test('only the latest cycle is judged: a fill of an ended cycle between the days does not count', () => {
    const cycles = [cycle(1, '2026-12-01', 0), cycle(2, '2026-12-05', 5)]
    expect(bookedNothingBetween(parts({ cycles, fills: [fill(3, '2026-12-04')] }), pair)).toBe(true)
    expect(bookedNothingBetween(parts({ cycles, fills: [fill(7, '2026-12-04')] }), pair)).toBe(false)
    expect(bookedNothingBetween(parts({ cycles, corrections: [corr(1, 'manual', '2026-12-04')] }), pair)).toBe(true)
  })
})

describe('the automatic merge', () => {
  const merged = (s: IbSetup) => autoMergeSplit(depsOf(s), SPLIT)

  test('the answers of every run (active, paused, closed) dated the owner\'s day move to the provider\'s day and the owner\'s row is deleted, in one mergeOwner call; a live check does not read the closed run', async () => {
    const { s, id: active } = await paired()
    const paused = await addRun(s, 10, 'paused')
    await answer(s, paused)
    await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
    // The closed run's books would fail with the merge (a sale of 30 shares against the 20 left): a live run would stop it, a closed run's answer moves unchecked.
    const closed = await addRun(s, 10, 'closed')
    await answer(s, closed)
    await sell(s, closed, 30)
    await s.f.repos.ibRunRepo.updateStatus(closed, 'closed', null, '2026-12-02')
    const spy = spyOn(s.f.repos.priceSplitRepo, 'mergeOwner')

    expect(await merged(s)).toEqual({ outcome: 'merged', pair: PAIR })

    expect(spy).toHaveBeenCalledTimes(1)
    const [ticker, ownerOn, providerOn, moves, close] = spy.mock.calls[0]!
    expect([ticker, ownerOn, providerOn, [...moves].sort((a, b) => a - b), close]).toEqual([
      'TQQQ', OWNER_ON, PROVIDER_ON, s.f.ib.corrections.map((c) => c.id).sort((a, b) => a - b), undefined,
    ])
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
    for (const runId of [active, paused, closed]) expect(answerDays(s, runId)).toEqual([PROVIDER_ON])
  })

  test('a fill after both days that the merge leaves alone (no cycle end either way) is merged', async () => {
    const { s, id } = await paired()
    await sell(s, id, 10)
    expect((await merged(s)).outcome).toBe('merged')
    expect(answerDays(s, id)).toEqual([PROVIDER_ON])
  })

  test('a pair that touches no run (the latest cycle starts after the later day) is merged all the same', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await addRun(s, 10, 'late')
    s.f.ib.cycles.find((c) => c.runId === id)!.startDate = '2026-12-07'
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
    await provider(s)
    expect(await merged(s)).toEqual({ outcome: 'merged', pair: PAIR })
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
  })

  test('no pair has the provider\'s day: none, nothing written', async () => {
    const { s } = await paired()
    expect(await autoMergeSplit(depsOf(s), { ...SPLIT, effectiveOn: '2026-12-05' })).toEqual({ outcome: 'none', pair: null })
    expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])
  })

  describe('asks instead', () => {
    const untouched = (s: IbSetup, runId: number) => {
      expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])
      expect(answerDays(s, runId)).toEqual([OWNER_ON])
    }

    test('a touched run booked a fill between the days: nothing moved, every touched run\'s plan is split-merge, one ib-split-merge-ask message', async () => {
      const { s, id } = await paired()
      const other = await addRun(s, 10, 'other')
      await seedIbFill(s, other, 'buy', 1, 900_000n, OWNER_ON)
      const spy = spyOn(s.f.repos.priceSplitRepo, 'mergeOwner')
      const sent: string[] = []
      const step = makeIbSplitMerge({ repos: s.f.repos, allowedChatIds: ['c1'], send: async (_c, text) => { sent.push(text) }, lang: 'en', today: () => '2026-12-08', now: () => new Date(TUE_AM) })

      await step(SPLIT, ctxOf(false))

      expect(spy).not.toHaveBeenCalled()
      untouched(s, id)
      for (const runId of [id, other]) {
        const plan = (await s.req('GET', `/api/ib/runs/${runId}`)).body.plan
        expect([plan.blocked, plan.splitBlock]).toEqual(['split-merge', { kind: 'merge', ...PAIR }])
      }
      const text = 'TQQQ: the provider reports a 2-for-1 split on 2026-12-04, and you entered one for 2026-12-03. Both count, and no orders go out for the runs on this ticker, until you decide on a run\'s page whether they are the same split.'
      expect(sent).toEqual([text])
      expect(s.f.notifications.map((n) => [n.runId, n.chatId, n.text])).toEqual([[null, 'c1', text]])
    })

    test('a touched run already answered the provider\'s day', async () => {
      const { s, id } = await paired()
      const other = await addRun(s, 10, 'other')
      await answer(s, other, PROVIDER_ON, 'none')
      expect(await merged(s)).toEqual({ outcome: 'asked', pair: PAIR })
      untouched(s, id)
      expect(answerDays(s, other)).toEqual([PROVIDER_ON])
    })

    test('the merge would change a run\'s cycle end: a sale of 20 shares sells out with the merged books and not with both splits counted', async () => {
      const { s, id } = await paired()
      await sell(s, id, 20)
      expect(await merged(s)).toEqual({ outcome: 'asked', pair: PAIR })
      untouched(s, id)
    })

    test('the merged books of a live run fail: a sale of 30 shares needs the double count', async () => {
      const { s, id } = await paired()
      await sell(s, id, 30)
      expect(await merged(s)).toEqual({ outcome: 'asked', pair: PAIR })
      untouched(s, id)
    })

    test('a move would date an answer before the run\'s latest cycle: the provider\'s day is the earlier one and lies before the cycle\'s start', async () => {
      const s = await ibSetup(TUE_AM)
      const id = await newIbRun(s, { splits: 20, costPpm: 0 })
      startCycleOn(s, id, '2026-12-03')
      await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: PROVIDER_ON, numerator: 2, denominator: 1 })
      await answer(s, id, PROVIDER_ON)
      await provider(s, '2026-12-02')
      expect(await autoMergeSplit(depsOf(s), { ...SPLIT, effectiveOn: '2026-12-02' })).toEqual({
        outcome: 'asked', pair: { ownerOn: PROVIDER_ON, providerOn: '2026-12-02', ratioNum: 2, ratioDen: 1 },
      })
      expect(answerDays(s, id)).toEqual([PROVIDER_ON])
    })
  })
})

describe('the merge step after a recorded split', () => {
  const stepOf = (s: IbSetup, sent: string[]) =>
    makeIbSplitMerge({ repos: s.f.repos, allowedChatIds: ['c1'], send: async (_c, text) => { sent.push(text) }, lang: 'en', today: () => '2026-12-08', now: () => new Date(TUE_AM) })

  test('merged: one ib-split-merged message, kind ib-split-merge in the notices feed', async () => {
    const { s } = await paired()
    const sent: string[] = []
    await stepOf(s, sent)(SPLIT, ctxOf(false))
    const text = 'TQQQ: the 2-for-1 split you entered for 2026-12-03 is the provider\'s split of 2026-12-04. The answers moved to 2026-12-04 and your entry was removed.'
    expect(sent).toEqual([text])
    expect(s.f.notifications.map((n) => [n.runId, n.text])).toEqual([[null, text]])
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
  })

  test('a record that replaced the owner\'s split of the same day (replacedOwner true): nothing merged, nothing asked, nothing told', async () => {
    const { s, id } = await paired()
    const spy = spyOn(s.f.repos.priceSplitRepo, 'mergeOwner')
    const sent: string[] = []
    await stepOf(s, sent)(SPLIT, ctxOf(true))
    expect([spy.mock.calls.length, sent, s.f.notifications]).toEqual([0, [], []])
    expect(answerDays(s, id)).toEqual([OWNER_ON])
  })

  test('a provider\'s split no owner\'s split pairs with: nothing told', async () => {
    const s = await ibSetup(TUE_AM)
    await addRun(s, 10, 'a')
    await provider(s)
    const sent: string[] = []
    await stepOf(s, sent)(SPLIT, ctxOf(false))
    expect([sent, s.f.notifications]).toEqual([[], []])
  })

  test('it never rejects: a failing read is logged', async () => {
    const { s } = await paired()
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      s.f.repos.priceSplitRepo.listForTicker = async () => { throw new Error('db-down') }
      await stepOf(s, [])(SPLIT, ctxOf(false))
      expect(error.mock.calls).toEqual([['[ib-split-merge] merge failed:', 'TQQQ', PROVIDER_ON, 'Error: db-down']])
    } finally {
      error.mockRestore()
    }
  })

  test('a run on " tqqq " is touched and merged (the locks and the reads go by the normalised ticker)', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await addIbRun(s.f, ' tqqq ', 'spaced', '2026-12-01')
    await ibFill(s.f, id, 'buy', 10, 900_000n, '2026-12-02')
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
    await answer(s, id)
    await seedClose(s, 'TQQQ', '2026-12-07', 900_000n)
    await provider(s)
    const sent: string[] = []
    await stepOf(s, sent)(SPLIT, ctxOf(false))
    expect(answerDays(s, id)).toEqual([PROVIDER_ON])
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
    expect(sent).toHaveLength(1)
  })

  test('a run whose ticker has no pair is not read: a run on another ticker stays as it is', async () => {
    const { s } = await paired()
    const other = await newIbRun(s, { name: 'spy', ticker: 'SPY' })
    await stepOf(s, [])(SPLIT, ctxOf(false))
    expect(s.f.ib.corrections.filter((c) => c.runId === other)).toEqual([])
  })
})
