import { describe, expect, test } from 'bun:test'
import { loadSplitHold } from '../src/domain/run-split-hold'
import { splitView } from '../src/domain/run-split-answer'
import { askSplitHold } from '../src/wire/split-hold-ask'
import { DAY, TODAY, mrWorld, vrWorld } from './run-split-answer-fixture'
import { logged } from './split-notice-fixture'

async function ask(w: Pick<Awaited<ReturnType<typeof mrWorld>>, 'f' | 'ref' | 'runId'>, o: { chats?: string[]; failSend?: boolean; failInsert?: boolean; lang?: 'en' | 'ko' } = {}) {
  const sent: { chatId: string; text: string; extra?: Record<string, unknown> }[] = []
  const { hold } = await loadSplitHold(w.f.repos, w.ref, TODAY)
  const view = await splitView(w.f.repos, w.ref, TODAY)
  const repos = { ...w.f.repos, notificationRepo: o.failInsert ? { insert: async () => { throw new Error('db-down') } } : w.f.repos.notificationRepo }
  const deps = {
    repos, notificationRepo: repos.notificationRepo, allowedChatIds: o.chats ?? ['c1'], lang: o.lang ?? 'en' as const,
    send: async (chatId: string, text: string, extra?: Record<string, unknown>) => {
      if (o.failSend) throw new Error('telegram-down')
      sent.push({ chatId, text, ...(extra === undefined ? {} : { extra }) })
    },
  }
  return { sent, deps, hold: hold!, prefill: view.prefill! }
}

describe('askSplitHold', () => {
  test('sends the question with its two buttons once, records it for the run and marks it asked', async () => {
    const w = await mrWorld()
    const a = await ask(w)
    expect(await askSplitHold(a.deps, w.ref, a.hold, a.prefill)).toBe(true)
    expect(a.sent).toHaveLength(1)
    expect(a.sent[0]!.text).toBe([
      `SOXL 1-for-10 on ${DAY} (Nasdaq calendar)`,
      `MR run #${w.runId} "mr" is held until you answer.`,
      'Shares after: 4 (from 45)   Cash in lieu: $25.00   (estimated)',
      "To edit the figures, open the run's page.",
    ].join('\n'))
    expect(a.sent[0]!.extra).toEqual({
      reply_markup: { inline_keyboard: [[{ text: 'Confirm', callback_data: `sp:c:${w.runId}:${DAY}:2500` }, { text: 'No split', callback_data: `sp:n:${w.runId}:${DAY}` }]] },
    })
    expect(w.f.notifications.map((n) => [n.runId, n.chatId])).toEqual([[w.runId, 'c1']])
    expect(w.f.runSplits.asks.has(`${w.runId}|${DAY}`)).toBe(true)
  })

  test('a second call, even with fresh dependencies, sends nothing: the mark is persistent', async () => {
    const w = await mrWorld()
    const first = await ask(w)
    await askSplitHold(first.deps, w.ref, first.hold, first.prefill)
    const second = await ask(w)
    expect(await askSplitHold(second.deps, w.ref, second.hold, second.prefill)).toBe(false)
    expect(second.sent).toEqual([])
    expect(w.f.notifications).toHaveLength(1)
  })

  test('a VR run is asked as VR, in Korean when so set', async () => {
    const w = await vrWorld()
    const a = await ask(w, { lang: 'ko' })
    await askSplitHold(a.deps, w.ref, a.hold, a.prefill)
    expect(a.sent[0]!.text.split('\n')[1]).toBe(`VR 런 #${w.runId} "vr"은(는) 답할 때까지 보류됩니다.`)
  })

  test('nothing recorded: not marked, so the next call asks again', async () => {
    const w = await mrWorld()
    const a = await ask(w, { failInsert: true })
    const errors = await logged(async () => { expect(await askSplitHold(a.deps, w.ref, a.hold, a.prefill)).toBe(false) })
    expect(errors.length).toBeGreaterThan(0)
    expect(w.f.runSplits.asks.size).toBe(0)
    const again = await ask(w)
    expect(await askSplitHold(again.deps, w.ref, again.hold, again.prefill)).toBe(true)
  })

  test('a send that fails is logged, the row stays and the question counts as asked', async () => {
    const w = await mrWorld()
    const a = await ask(w, { failSend: true })
    const errors = await logged(async () => { expect(await askSplitHold(a.deps, w.ref, a.hold, a.prefill)).toBe(true) })
    expect(errors.length).toBe(1)
    expect(w.f.notifications).toHaveLength(1)
    expect(w.f.runSplits.asks.size).toBe(1)
  })

  test('with no chat allowed the question is stored for the web and marked', async () => {
    const w = await mrWorld()
    const a = await ask(w, { chats: [] })
    expect(await askSplitHold(a.deps, w.ref, a.hold, a.prefill)).toBe(true)
    expect(a.sent).toEqual([])
    expect(w.f.notifications.map((n) => n.chatId)).toEqual(['web'])
  })

  test('two callers at once for one run and day send one question; the second waits and answers false', async () => {
    const w = await mrWorld()
    const a = await ask(w)
    const results = await Promise.all([
      askSplitHold(a.deps, w.ref, a.hold, a.prefill), askSplitHold(a.deps, w.ref, a.hold, a.prefill), askSplitHold(a.deps, w.ref, a.hold, a.prefill),
    ])
    expect(results).toEqual([true, false, false])
    expect(a.sent).toHaveLength(1)
    expect(w.f.notifications).toHaveLength(1)
    expect(await askSplitHold(a.deps, w.ref, { ...a.hold, effectiveOn: '2026-12-09' }, a.prefill)).toBe(true)
  })

  test('another split day is another question', async () => {
    const w = await mrWorld()
    const a = await ask(w)
    await askSplitHold(a.deps, w.ref, a.hold, a.prefill)
    expect(await askSplitHold(a.deps, w.ref, { ...a.hold, effectiveOn: '2026-12-09' }, a.prefill)).toBe(true)
  })
})
