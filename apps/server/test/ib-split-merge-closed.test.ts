import { describe, expect, test } from 'bun:test'
import { autoMergeSplit } from '../src/domain/ib/split-merge-run'
import type { IbSetup } from './ib-http-fixture'
import { addRun } from './ib-owner-split-fixture'
import { answer, answerDays, days, depsOf, merge, OWNER_ON, PAIR, paired, PROVIDER_ON, sell, SPLIT } from './ib-split-merge-fixture'

// Decision 6, R1: a closed run counts for the pair up to its close date; the merge reads it as of that date.
const closeOn = (s: IbSetup, id: number, day: string) => s.f.repos.ibRunRepo.updateStatus(id, 'closed', null, day)
const merged = (s: IbSetup) => autoMergeSplit(depsOf(s), SPLIT)
const untouched = (s: IbSetup) => expect(days(s)).toEqual([[OWNER_ON, 'owner'], [PROVIDER_ON, 'provider']])

describe('a closed run in the merge of an owner\'s split and a provider\'s', () => {
  test.each<[string, (s: IbSetup, b: number) => Promise<unknown>]>([
    // no answer of its own: it counts both splits (40 shares) now and 20 after the merge; nothing is booked between the two days
    ['sold 30 shares and was closed on the provider\'s day (12-04)', async (s, b) => { await sell(s, b, 30, PROVIDER_ON); await closeOn(s, b, PROVIDER_ON) }],
    ['has an answer the merge would move from 12-03 to 12-04, closed on 12-03', async (s, b) => { await answer(s, b); await closeOn(s, b, OWNER_ON) }],
    ['sold 15 of its 20 shares on 12-03 on the owner\'s split alone, closed that day', async (s, b) => { await sell(s, b, 15, OWNER_ON); await closeOn(s, b, OWNER_ON) }],
  ])('B %s: the merge would break its books or move it past its close, so 422 ib-split-in-use with B and the automatic merge asks', async (_what, arrange) => {
    const { s, id } = await paired()
    const b = await addRun(s, 10, 'b')
    await arrange(s, b)
    const answers = () => [answerDays(s, id), answerDays(s, b)]
    const before = answers()
    expect(before[0]).toEqual([OWNER_ON])
    expect(await merged(s)).toEqual({ outcome: 'asked', pair: PAIR })
    untouched(s)
    expect(await merge(s, id)).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [b] } })
    untouched(s)
    expect(answers()).toEqual(before)
  })

  test('B closed on 12-02 (before the pair): merged as before', async () => {
    const { s, id } = await paired()
    const b = await addRun(s, 10, 'b')
    await answer(s, b)
    await sell(s, b, 5, '2026-12-02')
    await closeOn(s, b, '2026-12-02')
    expect(await merged(s)).toEqual({ outcome: 'merged', pair: PAIR })
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
    expect([answerDays(s, id), answerDays(s, b)]).toEqual([[PROVIDER_ON], [PROVIDER_ON]])
  })

  // D3: a closed run that assumes the owner's split with no answer is checked like a live one; its books still pass, so the merge goes through.
  test.each(['manual', 'automatic'] as const)('B closed on 12-03 assumes the owner\'s split with no answer, its books still pass after the merge: the %s merge goes through', async (how) => {
    const { s, id } = await paired()
    const b = await addRun(s, 10, 'b')
    await closeOn(s, b, OWNER_ON)
    if (how === 'manual') expect(await merge(s, id)).toEqual({ status: 204, body: null })
    else expect(await merged(s)).toEqual({ outcome: 'merged', pair: PAIR })
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
    expect([answerDays(s, id), answerDays(s, b)]).toEqual([[PROVIDER_ON], []])
  })

  test.each([true, false])('B closed on the provider\'s day (12-04) reads both splits, so the merge moves its split with answer %p and goes through', async (answered) => {
    const { s, id } = await paired()
    const b = await addRun(s, 10, 'b')
    if (answered) await answer(s, b)
    await closeOn(s, b, PROVIDER_ON)
    expect(await merge(s, id)).toEqual({ status: 204, body: null })
    expect(days(s)).toEqual([[PROVIDER_ON, 'provider']])
    expect(answerDays(s, b)).toEqual(answered ? [PROVIDER_ON] : [])
  })
})
