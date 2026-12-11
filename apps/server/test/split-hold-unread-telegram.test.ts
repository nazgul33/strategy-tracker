import { describe, expect, spyOn, test } from 'bun:test'
import { answerAuto, splitView } from '../src/domain/run-split-answer'
import { loadSplitHold } from '../src/domain/run-split-hold'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { askSplitHold } from '../src/wire/split-hold-ask'
import { storedAnswerText } from '../src/wire/split-hold-text'
import { DAY, TODAY, mrWorld, vrWorld } from './run-split-answer-fixture'

// A calendar entry of SOXL that lists the split but whose ratio could not be read.
const unread = (f: { cal: { rows: { numerator: number | null; denominator: number | null }[] } }) => {
  for (const r of f.cal.rows) Object.assign(r, { numerator: null, denominator: null })
}
const NO_RATIO = { numerator: null, denominator: null }

describe('the Telegram question and presses on a hold with no ratio', () => {
  const question = (runId: number, strategy = 'MR', name = 'mr') => [
    `A split of SOXL is listed for ${DAY}, ratio unknown. Answer it on the run's page, or say there was no split.`,
    `${strategy} run #${runId} "${name}" is held until you answer.`,
  ].join('\n')

  async function asked(lang: 'en' | 'ko' = 'en') {
    const m = await mrWorld()
    unread(m.f)
    const sent: { text: string; extra?: Record<string, unknown> }[] = []
    const view = await splitView(m.f.repos, m.ref, TODAY)
    const deps = { repos: m.f.repos, notificationRepo: m.f.repos.notificationRepo, allowedChatIds: ['c1'], lang, send: async (_c: string, text: string, extra?: Record<string, unknown>) => { sent.push({ text, ...(extra === undefined ? {} : { extra }) }) } }
    return { m, sent, view, deps }
  }

  test('the question names the unknown ratio, has only the No split button, is recorded and marks the hold asked once', async () => {
    const { m, sent, view, deps } = await asked()
    expect(await askSplitHold(deps, m.ref, view.hold!, view.prefill!)).toBe(true)
    expect(sent).toEqual([{ text: question(m.runId), extra: { reply_markup: { inline_keyboard: [[{ text: 'No split', callback_data: `sp:n:${m.runId}:${DAY}` }]] } } }])
    expect(m.f.notifications.map((n) => [n.runId, n.chatId])).toEqual([[m.runId, 'c1']])
    expect(m.f.runSplits.asks.has(`${m.runId}|${DAY}`)).toBe(true)
    expect(await askSplitHold(deps, m.ref, view.hold!, view.prefill!)).toBe(false)
    expect(sent).toHaveLength(1)
  })

  test('the Korean question is sent the same way, with no placeholder left', async () => {
    const { m, sent, view, deps } = await asked('ko')
    expect(await askSplitHold(deps, m.ref, view.hold!, view.prefill!)).toBe(true)
    expect(sent[0]!.text).toContain('SOXL')
    expect(sent[0]!.text.split('\n')[1]).toBe(`MR 런 #${m.runId} "mr"은(는) 답할 때까지 보류됩니다.`)
    expect(sent[0]!.text).toContain(DAY)
    expect(sent[0]!.text).not.toMatch(/[{}]/)
    expect(sent[0]!.extra).toEqual({ reply_markup: { inline_keyboard: [[{ text: '분할 없음', callback_data: `sp:n:${m.runId}:${DAY}` }]] } })
  })

  test('a readable hold is asked as before, with Confirm and No split', async () => {
    const m = await mrWorld()
    const sent: Record<string, unknown>[] = []
    const view = await splitView(m.f.repos, m.ref, TODAY)
    const deps = { repos: m.f.repos, notificationRepo: m.f.repos.notificationRepo, allowedChatIds: ['c1'], lang: 'en' as const, send: async (_c: string, _t: string, extra?: Record<string, unknown>) => { sent.push(extra!) } }
    expect(await askSplitHold(deps, m.ref, view.hold!, view.prefill!)).toBe(true)
    expect(sent[0]).toEqual({ reply_markup: { inline_keyboard: [[{ text: 'Confirm', callback_data: `sp:c:${m.runId}:${DAY}:2500` }, { text: 'No split', callback_data: `sp:n:${m.runId}:${DAY}` }]] } })
  })

  test('a Confirm press stores nothing and answers the worded refusal; No split stores a null ratio', async () => {
    const m = await mrWorld()
    unread(m.f)
    const sent: string[] = []
    const actions = makeSplitHoldActions({ repos: m.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => TODAY, send: async (_c, text) => { sent.push(text) } })
    await actions.onSplitHold('c1', `sp:c:${m.runId}:${DAY}:2500`)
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
    const actions = makeSplitHoldActions({ repos: m.f.repos, allowedChatIds: ['c1'], lang: 'ko', today: () => TODAY, send: async (_c, text) => { sent.push(text) } })
    await actions.onSplitHold('c1', `sp:c:${m.runId}:${DAY}:2500`)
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
        await answerAuto(v.f.repos, v.ref, (await loadSplitHold(v.f.repos, v.ref, TODAY)).hold!, TODAY)
        const sent: string[] = []
        const actions = makeSplitHoldActions({ repos: v.f.repos, allowedChatIds: ['c1'], lang, today: () => TODAY, send: async (_c, text) => { sent.push(text) } })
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
