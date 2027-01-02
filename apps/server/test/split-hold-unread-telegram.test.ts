import { describe, expect, spyOn, test } from 'bun:test'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { storedAnswerText } from '../src/wire/split-hold-text'
import { DAY, TODAY, mrWorld, vrWorld } from './run-split-answer-fixture'
import { noHooks } from './no-hooks'

// A calendar entry of SOXL that lists the split but whose ratio could not be read.
const unread = (f: { cal: { rows: { numerator: number | null; denominator: number | null }[] } }) => {
  for (const r of f.cal.rows) Object.assign(r, { numerator: null, denominator: null })
}
const NO_RATIO = { numerator: null, denominator: null }

describe('the Telegram presses on a hold with no ratio', () => {
  test('a Confirm press stores nothing and answers the worded refusal; No split stores a null ratio', async () => {
    const m = await mrWorld()
    unread(m.f)
    const sent: string[] = []
    const actions = makeSplitHoldActions({ splitHooks: noHooks, repos: m.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => TODAY, send: async (_c, text) => { sent.push(text) } })
    await actions.onSplitHold('c1', `sp:c:${m.runId}:${DAY}:2500:4`)
    expect(m.f.runSplits.answers).toEqual([])
    expect(sent).toEqual(["This split has no ratio yet, so Confirm cannot answer it. Answer on the run's page with the ratio, or press No split."])
    await actions.onSplitHold('c1', `sp:n:${m.runId}:${DAY}`)
    expect(m.f.runSplits.answers[0]).toMatchObject({ kind: 'none', ...NO_RATIO })
    expect(sent[1]).toContain('no split')
    expect(sent[1]).not.toMatch(/null|NaN|\?-for-\?/)
  })

  test('the refusal is worded in Korean too', async () => {
    const m = await mrWorld()
    unread(m.f)
    const sent: string[] = []
    const actions = makeSplitHoldActions({ splitHooks: noHooks, repos: m.f.repos, allowedChatIds: ['c1'], lang: 'ko', today: () => TODAY, send: async (_c, text) => { sent.push(text) } })
    await actions.onSplitHold('c1', `sp:c:${m.runId}:${DAY}:2500:4`)
    expect(sent[0]).toContain('비율')
    expect(sent[0]).not.toBe('처리하지 못했습니다. 런 페이지에서 답하세요.')
  })

  test('the stored none answer reads "ratio unknown", never ?-for-?', async () => {
    const m = await mrWorld()
    unread(m.f)
    await m.call('POST', `/runs/${m.runId}/split-answers`, { effectiveOn: DAY, kind: 'none', sharesBefore: 45 })
    const text = await storedAnswerText(m.f.repos, m.ref, m.f.runSplits.answers[0]!, 'en')
    expect(text).toBe(`MR run #${m.runId} "mr": the split of SOXL on ${DAY} (ratio unknown) answered: no split. The run goes on as it was.`)
  })

  test('an old No split press on a ratio-less hold the run answered by itself says it is already answered, and logs no failure', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const lang of ['en', 'ko'] as const) {
        const v = await vrWorld({}, 0)
        unread(v.f)
        // such an answer is stored no more (a split with no ratio is asked), but old rows are
        await v.f.repos.runSplitRepo.insert({
          runId: v.runId, ticker: 'SOXL', effectiveOn: DAY, ...NO_RATIO, kind: 'auto', sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0, stateBefore: null,
        })
        const sent: string[] = []
        const actions = makeSplitHoldActions({ splitHooks: noHooks, repos: v.f.repos, allowedChatIds: ['c1'], lang, today: () => TODAY, send: async (_c, text) => { sent.push(text) } })
        await actions.onSplitHold('c1', `sp:n:${v.runId}:${DAY}`)
        expect(v.f.runSplits.answers).toHaveLength(1)
        expect(sent).toHaveLength(1)
        if (lang === 'en') {
          expect(sent[0]).toBe(`Already answered. VR run #${v.runId} "vr": the split of SOXL on ${DAY} (ratio unknown) was answered by itself: the run held no shares.`)
        } else {
          expect(sent[0]).toStartWith('이미 답했습니다.')
          expect(sent[0]).not.toContain('처리하지 못했습니다')
          expect(sent[0]).not.toMatch(/[{}]/)
        }
      }
      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })
})
