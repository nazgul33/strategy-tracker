import { describe, expect, test } from 'bun:test'
import { buildSplitHoldKeyboard } from '@st/telegram'
import { t } from '@st/telegram/i18n'
import { renderTodayAnswer } from '@st/telegram/split-pause'
import { serializeState } from '../src/domain/mr/state-json'
import { splitView } from '../src/domain/run-split-answer'
import { makeSplitHoldActions } from '../src/wire/split-hold-actions'
import { DAY, TODAY, mrWorld, vrWorld } from './run-split-answer-fixture'
import { logged } from './split-notice-fixture'
import { noHooks } from './no-hooks'

const UNANSWERED = `SOXL split on ${DAY} is not answered. Answer it on the run page first.`

async function setup(kind: 'mr' | 'vr' = 'mr', lang: 'en' | 'ko' = 'en') {
  const w = kind === 'mr' ? await mrWorld() : await vrWorld()
  const sent: [string, string][] = []
  const after: number[] = []
  const extras: (Record<string, unknown> | undefined)[] = []
  const actions = makeSplitHoldActions({
    repos: w.f.repos, allowedChatIds: ['c1'], lang, today: () => TODAY,
    send: async (chatId, text, extra) => { sent.push([chatId, text]); extras.push(extra) },
    splitHooks: { look: noHooks.look, sendToday: async (runId) => { after.push(runId); return { kind: 'sent', same: false } } },
  })
  const press = (data: string) => actions.onSplitHold('c1', data)
  return { w, sent, extras, after, press, data: (k: 'c' | 'n', cents = 2500, shares = 4) => `sp:${k}:${w.runId}:${DAY}${k === 'c' ? `:${cents}:${shares}` : ''}`, answers: () => w.f.runSplits.answers }
}

describe('makeSplitHoldActions', () => {
  test('Confirm stores the pre-fill as confirmed, replies with the stored figures and asks for today\'s orders once', async () => {
    const s = await setup()
    await s.press(s.data('c'))
    expect(s.answers()).toHaveLength(1)
    expect(s.answers()[0]).toMatchObject({ runId: s.w.runId, kind: 'confirmed', effectiveOn: DAY, sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 2500 })
    expect(s.sent).toEqual([['c1', `MR run #${s.w.runId} "mr": SOXL 1-for-10 on ${DAY} answered. Shares after: 4 (from 45), cash in lieu $25.00.`]])
    expect(s.after).toEqual([s.w.runId])
  })

  test('a Confirm whose cash is not the pre-fill of the moment stores nothing and replies split-hold-figures-changed with the current figures', async () => {
    const s = await setup()
    await s.press(s.data('c', 1200))
    expect(s.answers()).toEqual([])
    expect(s.w.f.ledger).toHaveLength(0)
    expect(s.after).toEqual([])
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]![1]).toBe(
      'The figures changed since this question was sent.\nCurrent figures: shares after 4 (from 45), cash in lieu $25.00. Press Confirm below to answer with them, or answer on the run\'s page.',
    )
    await s.press(s.data('c', 2500))
    expect(s.answers()[0]).toMatchObject({ kind: 'confirmed', cashInLieuCents: 2500 })
  })

  test('a stale confirm re-asks with buttons', async () => {
    const s = await setup()
    await s.press(s.data('c', 1200))
    expect(s.answers()).toEqual([])
    expect(s.extras).toEqual([{ reply_markup: buildSplitHoldKeyboard(s.w.runId, DAY, 2500, 4, { confirm: 'Confirm', none: 'No split' }) }])
    expect(s.sent[0]![1]).toStartWith('The figures changed since this question was sent.')
  })

  test('an old 4-field press stores nothing and names the question that is open', async () => {
    const s = await setup()
    await s.press(`sp:c:${s.w.runId}:${DAY}`)
    expect(s.sent).toEqual([['c1', UNANSWERED]])
    expect(s.extras).toEqual([undefined])
    expect(s.answers()).toEqual([])
    expect(s.after).toEqual([])
    const out = await setup()
    await out.press('sp:c:abc:2026-12-08')
    expect(out.sent).toEqual([])
  })

  test('No split stores none and says the run goes on as it was', async () => {
    const s = await setup()
    await s.press(s.data('n'))
    expect(s.answers()[0]).toMatchObject({ kind: 'none', sharesAfter: null, sharesBefore: 45 })
    expect(s.sent[0]![1]).toBe(`MR run #${s.w.runId} "mr": SOXL 1-for-10 on ${DAY} answered: no split. The run goes on as it was.`)
    expect(s.after).toEqual([s.w.runId])
  })

  test('a VR run is answered the same way', async () => {
    const s = await setup('vr')
    await s.press(s.data('c'))
    expect(s.answers()[0]).toMatchObject({ kind: 'confirmed', sharesAfter: 4 })
    expect(s.sent[0]![1]).toStartWith(`VR run #${s.w.runId} "vr"`)
  })

  test('a second press replies split-hold-already with the stored answer, writes nothing and calls nothing', async () => {
    const s = await setup()
    await s.press(s.data('c'))
    const state = serializeState(s.w.f.states.get(s.w.runId)!)
    const ledger = s.w.f.ledger.length
    await s.press(s.data('n'))
    await s.press(s.data('c'))
    expect(s.answers()).toHaveLength(1)
    expect(s.answers()[0]!.kind).toBe('confirmed')
    expect(serializeState(s.w.f.states.get(s.w.runId)!)).toBe(state)
    expect(s.w.f.ledger).toHaveLength(ledger)
    expect(s.after).toEqual([s.w.runId])
    expect(s.sent.slice(1).map(([, text]) => text)).toEqual(Array(2).fill(`Already answered. MR run #${s.w.runId} "mr": SOXL 1-for-10 on ${DAY} answered. Shares after: 4 (from 45), cash in lieu $25.00.`))
  })

  test('the reply is in Korean when so set', async () => {
    const s = await setup('mr', 'ko')
    await s.press(s.data('c'))
    expect(s.sent[0]![1]).toContain('분할에 답했습니다')
    await s.press(s.data('c'))
    expect(s.sent[1]![1]).toStartWith('이미 답했습니다.')
  })

  test('a button of another day names the open question, of a run that is gone says out of date, of a closed run that it is closed', async () => {
    const s = await setup()
    await s.press(`sp:c:${s.w.runId}:2026-12-09:2500:4`)
    await s.press(`sp:c:987654:${DAY}:2500:4`)
    s.w.f.runs.find((r) => r.id === s.w.runId)!.status = 'closed'
    await s.press(s.data('c'))
    expect(s.sent.map(([, text]) => text)).toEqual([UNANSWERED, t('split-hold-stale', 'en'), `Run ${s.w.runId} is closed.`])
    expect(s.answers()).toEqual([])
    expect(s.after).toEqual([])
  })

  test('a fill dated on or after the split day replies with the count and the steps, and stores nothing', async () => {
    const s = await setup()
    await s.w.f.repos.fillRepo.insert({ runId: s.w.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 100_000n, fee: 0, filledOn: DAY, source: 'manual' })
    await s.press(s.data('c'))
    expect(s.sent[0]![1]).toStartWith(`Fills dated on or after the split: 1 on ${DAY}.`)
    expect(s.answers()).toEqual([])
    expect(s.after).toEqual([])
  })

  test('malformed data replies nothing and writes nothing', async () => {
    const s = await setup()
    for (const bad of ['sp:', 'sp:x:1:2026-12-08', 'sp:c:abc:2026-12-08:0:4', 'sp:c:1:2026-12-8:0:4', 'sp:c:1:2026-12-08:-5:4', 'sp:c:1:2026-12-08:1.5:4', 'sp:c:1:2026-12-08:0:-4', 'sp:n:1:2026-12-08:0', 'sp:c:1:2026-12-08:0:4:extra', `sp:c:${s.w.runId}`]) await s.press(bad)
    expect(s.sent).toEqual([])
    expect(s.answers()).toEqual([])
    expect(s.after).toEqual([])
  })

  test('a press from a chat that is not allowed is ignored', async () => {
    const s = await setup()
    const actions = makeSplitHoldActions({ repos: s.w.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => TODAY, send: async (c, t) => { s.sent.push([c, t]) }, splitHooks: noHooks })
    await actions.onSplitHold('intruder', s.data('c'))
    expect(s.sent).toEqual([])
    expect(s.answers()).toEqual([])
  })

  test('a throw of the sender is logged without hiding the reply, which says the orders failed', async () => {
    const t = await setup()
    const throwing = makeSplitHoldActions({
      repos: t.w.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => TODAY, send: async (c, text) => { t.sent.push([c, text]) },
      splitHooks: { look: noHooks.look, sendToday: async () => { throw new Error('orders-broke') } },
    })
    const errors = await logged(() => throwing.onSplitHold('c1', t.data('c')))
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]![1].split('\n')).toEqual([expect.stringContaining('answered. Shares after: 4'), renderTodayAnswer({ kind: 'none', why: 'failed' }, 'en', 'SOXL')])
    expect(errors).toEqual([['sending today\'s orders after the split answer failed:', t.w.runId, 'Error: orders-broke']])
  })

  test('an unexpected failure is logged and answered with split-hold-failed; it never throws', async () => {
    const s = await setup()
    s.w.f.repos.runSplitRepo.listForRun = async () => { throw new Error('db-down') }
    const errors = await logged(() => s.press(s.data('c')))
    expect(s.sent.map(([, text]) => text)).toEqual(['That did not work. Answer on the run\'s page.'])
    expect(errors).toEqual([['split hold action failed:', { runId: s.w.runId, effectiveOn: DAY }, 'Error: db-down']])
  })

  test('the pre-fill is read at the press: the answer stores what the run holds then', async () => {
    const s = await setup()
    const before = await splitView(s.w.f.repos, s.w.ref, TODAY)
    s.w.f.priceHistory.push({ ticker: 'SOXL', tradeDate: '2026-12-08', close: 60_000n })
    const view = await splitView(s.w.f.repos, s.w.ref, TODAY)
    await s.press(s.data('c', view.prefill!.cashInLieuCents!))
    expect(s.answers()[0]!.cashInLieuCents).toBe(view.prefill!.cashInLieuCents!)
    expect(before.prefill!.sharesBefore).toBe(s.answers()[0]!.sharesBefore)
  })
})

describe('the old 4-field press', () => {
  test('an id below 1 is dropped without a reply, as a malformed press is', async () => {
    const s = await setup()
    await s.press(`sp:c:0:${DAY}`)
    await s.press(`sp:c:0:${DAY}:0:4`)
    expect(s.sent).toEqual([])
    expect(s.answers()).toEqual([])
    await s.press(`sp:c:${s.w.runId}:${DAY}`)
    expect(s.sent).toEqual([['c1', UNANSWERED]])
  })
})
