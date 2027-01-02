import { describe, test, expect } from 'bun:test'
import { makeIbActions } from '../src/wire/ib-actions'
import { ibOrderButtons } from '../src/wire/ib-orders'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibFill, ibRunInput, seedCloses, seedRef } from './ib-day-fixture'
import { fixSent } from './ib-plan-fixture'
import { noHooks } from './no-hooks'

const FRI = '2026-12-04'
const NOW = () => new Date(`${IB_TODAY}T09:15:00Z`)

/** Run 200001 on TQQQ since Friday holding 10 shares at 04:15 New York on IB_TODAY, with a provider's split of that day. */
async function setup(ratio: [number, number]) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  f.ib.cycles[0]!.startDate = FRI
  await ibFill(f, runId, 'buy', 10, 500_000n, FRI)
  // the closes as a provider's record of a 2-for-1 leaves them: rewritten in its terms
  await seedCloses(f, 'TQQQ', [[FRI, 250_000n], [IB_PREV, 250_000n]])
  await seedRef(f, IB_TODAY, 250_000n)
  await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: ratio[0], denominator: ratio[1] }, [])
  const sent: [string, string][] = []
  const actions = makeIbActions({
    splitHooks: noHooks,
    repos: f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => IB_TODAY, now: NOW,
    send: async (chatId, text) => { sent.push([chatId, text]) },
  })
  return { f, runId, sent, actions }
}

describe('the orders message of a run whose answer has another ratio than the recorded split', () => {
  test('the plan\'s mismatch is in the message after the assumed-split lines, and the logged day carries its plan', async () => {
    const s = await setup([2, 1])
    await s.f.repos.ibCorrectionRepo.insert({ runId: s.runId, kind: 'split', effectiveOn: IB_TODAY, ratioNum: 3, ratioDen: 2, shares: null, avgPrice: null, amountCents: null, note: null })
    const logged = await fixSent(s.f.repos, s.runId, IB_TODAY, '04:15')
    expect(logged.plan.date).toBe(IB_TODAY)
    const lines = logged.chunks.join('\n').split('\n')
    expect(lines.filter((l) => l.includes('the recorded split is'))).toEqual([
      `Your answer to the split of ${IB_TODAY} is 3-for-2; the recorded split is 2-for-1. Take the answer back on the run's page and answer again.`,
    ])
  })
})

describe('ibOrderButtons: a split of a later day than the plan\'s', () => {
  const split = (effectiveOn: string) => ({ effectiveOn, ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 10, avgBefore: 1_000_000n, shares: 20, avg: 500_000n })

  test('a split of a later day than the plan\'s gets no button', () => {
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [split('2026-12-09')], assumedDays: [] }, 'en')).toBeUndefined()
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [split(IB_TODAY), split('2026-12-09')], assumedDays: [] }, 'en')).toEqual({
      reply_markup: { inline_keyboard: [[{ text: 'Split as assumed', callback_data: `ib:s:7:${IB_TODAY}` }]] },
    })
  })
})
