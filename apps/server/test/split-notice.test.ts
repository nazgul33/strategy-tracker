import { describe, test, expect } from 'bun:test'
import { HEAD, HINT, logged, NONE, RUNS_UNKNOWN, setup, SPLIT, type Opts, type Run } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'

const DAY = SPLIT.effectiveOn
const run = (id: number, name: string, status = 'active'): Run => ({ id, name, ticker: 'TQQQ', status })
const REPLACED = 'TQQQ: the provider now reports a 2-for-1 split on 2026-12-08. It replaces the split entered by hand.'
const AMENDED = 'TQQQ: the provider now reports the split of 2026-12-08 as 2-for-1; it was recorded as 3-for-2.'
const AMENDED_FROM = { numerator: 3, denominator: 2 }

describe('makeSplitNotice', () => {
  test('names the IB runs and the MR and VR runs of the ticker, active and paused only, the tickers compared trimmed and upper-cased', async () => {
    const s = setup({
      hold: {},
      mr: [
        { id: 3, name: 'Mr paused', ticker: 'TQQQ', status: 'paused' },
        { id: 1, name: 'Mr active', ticker: ' tqqq', status: 'active' },
        { id: 2, name: 'Mr closed', ticker: 'TQQQ', status: 'closed' },
        { id: 4, name: 'Mr other', ticker: 'SOXL', status: 'active' },
      ],
      vr: [
        { id: 100002, name: 'Vr closed', ticker: 'TQQQ', status: 'closed' },
        { id: 100003, name: 'Vr other', ticker: 'SOXL', status: 'paused' },
        { id: 100001, name: 'Vr active', ticker: 'TQQQ', status: 'active' },
      ],
      ib: [
        { id: 200004, name: 'Ib other', ticker: 'SOXL', status: 'active' },
        { id: 200003, name: 'Ib paused', ticker: 'Tqqq ', status: 'paused' },
        { id: 200002, name: 'Ib closed', ticker: 'TQQQ', status: 'closed' },
        { id: 200001, name: 'Ib active', ticker: 'TQQQ', status: 'active' },
      ],
    })
    await s.notice({ ...SPLIT, ticker: ' tqqq ' }, ctxOf(false))
    expect(s.sent).toEqual([['c1', [
      HEAD,
      `IB runs assume it until you answer: #200001 Ib active, #200003 Ib paused.${HINT}`,
      'MR and VR runs on it are held until you answer: #1 Mr active, #3 Mr paused, #100001 Vr active. Answer on Telegram or on the run\'s page.',
    ].join('\n')]])
  })

  test('a ticker nobody trades gets the none line', async () => {
    const s = setup({
      mr: [{ id: 1, name: 'Mr', ticker: 'SOXL', status: 'active' }],
      vr: [{ id: 100001, name: 'Vr', ticker: 'TQQQ', status: 'closed' }],
      ib: [{ id: 200001, name: 'Ib', ticker: 'TQQQM', status: 'active' }],
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', `${HEAD}\n${NONE}`]])
  })

  test('a send that fails is logged under the kind price-split, and the notification stays stored', async () => {
    const s = setup({ failSend: true })
    const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(errors).toEqual([['notice failed:', 'price-split', { runId: null, chatId: 'c1' }, 'Error: telegram-down']])
    expect(s.rows).toEqual([{ runId: null, chatId: 'c1', text: `${HEAD}\n${NONE}` }])
  })

  test('every allowed chat gets the message and its own notification; with no chat the notice is stored for the web', async () => {
    const two = setup({ chats: ['c1', 'c2'] })
    await two.notice(SPLIT, ctxOf(false))
    expect(two.sent.map(([chatId]) => chatId)).toEqual(['c1', 'c2'])
    expect(two.rows.map((r) => [r.runId, r.chatId])).toEqual([[null, 'c1'], [null, 'c2']])

    const web = setup({ chats: [] })
    await web.notice(SPLIT, ctxOf(false))
    expect(web.sent).toEqual([])
    expect(web.rows).toEqual([{ runId: null, chatId: 'web', text: `${HEAD}\n${NONE}` }])
  })

  test.each([
    { why: 'replaced the owner\'s split', ctx: ctxOf(true), head: `${REPLACED} The stored prices were refreshed.` },
    { why: 'replaced it with nothing to refresh', ctx: ctxOf(true, { refreshed: false }), head: `${REPLACED} No stored price is dated before it, so none changed.` },
    { why: 'corrected a ratio', ctx: ctxOf(false, { amendedFrom: AMENDED_FROM }), head: `${AMENDED} The record and the stored prices were corrected.` },
    { why: 'corrected it with nothing to refresh', ctx: ctxOf(false, { amendedFrom: AMENDED_FROM, refreshed: false }), head: `${AMENDED} The record was corrected; no stored price is dated before it.` },
  ])('the head says what the record did: it $why', async ({ ctx, head }) => {
    const s = setup({})
    await s.notice(SPLIT, ctx)
    expect(s.sent[0]![1].split('\n')[0]).toBe(head)
  })

  describe('the IB runs by their answer for the split day', () => {
    const ASSUME = 'IB runs assume it until you answer: '
    const KEEP = 'IB runs that already have an answer for that day keep it: '
    const MISMATCH = 'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: '

    test('no answer, an answer that stands, and a split answer with another ratio each get their line, in that order', async () => {
      const s = setup({
        hold: {},
        mr: [run(1, 'Mr')],
        ib: [run(200006, 'Same ratio'), run(200005, 'Other ratio', 'paused'), run(200004, 'Denied'), run(200003, 'Fixed'), run(200002, 'Closed', 'closed'), run(200001, 'Open')],
        corrections: {
          200002: [{ id: 1, kind: 'none', effectiveOn: DAY }],
          200003: [{ id: 2, kind: 'manual', effectiveOn: DAY }],
          200004: [{ id: 3, kind: 'none', effectiveOn: DAY }],
          200005: [{ id: 4, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2 }],
          200006: [{ id: 5, kind: 'split', effectiveOn: DAY, ratioNum: 4, ratioDen: 2 }],
        },
      })
      await s.notice(SPLIT, ctxOf(false))
      expect(s.sent).toEqual([['c1', [
        HEAD,
        `${ASSUME}#200001 Open.${HINT}`,
        `${KEEP}#200003 Fixed, #200004 Denied, #200006 Same ratio.`,
        `${MISMATCH}#200005 Other ratio (3-for-2).`,
        'MR and VR runs on it are held until you answer: #1 Mr. Answer on Telegram or on the run\'s page.',
      ].join('\n')]])
      // a closed run is not listed, so its corrections are not read
      expect([...s.correctionReads].sort()).toEqual([200001, 200003, 200004, 200005, 200006])
    })

    test('a cash correction on the day and an answer dated another day leave the run assuming; the newest answer of the day counts', async () => {
      const s = setup({
        ib: [run(200001, 'Cash'), run(200002, 'Day off'), run(200003, 'Newest')],
        corrections: {
          200001: [{ id: 1, kind: 'cash', effectiveOn: DAY }],
          200002: [{ id: 2, kind: 'none', effectiveOn: '2026-12-07' }, { id: 3, kind: 'split', effectiveOn: '2026-12-09', ratioNum: 3, ratioDen: 1 }],
          200003: [{ id: 4, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 1 }, { id: 5, kind: 'none', effectiveOn: DAY }],
        },
      })
      await s.notice(SPLIT, ctxOf(false))
      expect(s.sent).toEqual([['c1', [HEAD, `${ASSUME}#200001 Cash, #200002 Day off.${HINT}`, `${KEEP}#200003 Newest.`].join('\n')]])
    })

    test('the run that entered a 3-for-2 split by hand is named with its ratio when the provider\'s 2-for-1 replaces it', async () => {
      const s = setup({
        ib: [run(200001, 'Entered'), run(200002, 'Sibling')],
        corrections: { 200001: [{ id: 1, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2 }] },
      })
      await s.notice(SPLIT, ctxOf(true))
      expect(s.sent).toEqual([['c1', [
        `${REPLACED} The stored prices were refreshed.`,
        `${ASSUME}#200002 Sibling.${HINT}`,
        `${MISMATCH}#200001 Entered (3-for-2).`,
      ].join('\n')]])
    })

    test('a run whose corrections cannot be read is listed as assuming, and the failure is logged', async () => {
      const s = setup({
        ib: [run(200001, 'Unread'), run(200002, 'Fixed')],
        corrections: { 200001: [{ id: 1, kind: 'none', effectiveOn: DAY }], 200002: [{ id: 2, kind: 'manual', effectiveOn: DAY }] },
        failCorrections: 200001,
      })
      const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
      expect(errors).toEqual([['[splits] split notice: the corrections of an IB run could not be read:', 200001, 'TQQQ', '2026-12-08', 'Error: db-down']])
      expect(s.sent).toEqual([['c1', [HEAD, `${ASSUME}#200001 Unread.${HINT}`, `${KEEP}#200002 Fixed.`].join('\n')]])
    })

    test('on a corrected ratio a run with no answer is told it now assumes the new one, a run that answered the old ratio is named with it, and a run whose latest cycle began after the split is not named', async () => {
      const s = setup({
        ib: [run(200001, 'Assuming'), run(200002, 'Answered none'), run(200003, 'New cycle'), run(200004, 'Also assuming'), run(200005, 'Old ratio')],
        corrections: { 200002: [{ id: 1, kind: 'none', effectiveOn: DAY }], 200005: [{ id: 2, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2 }] },
        cycles: { 200001: '2026-12-01', 200003: '2026-12-09' },
      })
      await s.notice(SPLIT, ctxOf(false, { amendedFrom: AMENDED_FROM }))
      expect(s.sent[0]![1].split('\n')).toEqual([
        `${AMENDED} The record and the stored prices were corrected.`,
        'IB runs that assumed the split now assume it as 2-for-1, and their books change. An active run whose orders of today no longer match gets a message to cancel them; its next orders come on the next trading morning: #200001 Assuming, #200004 Also assuming.',
        `${KEEP}#200002 Answered none.`,
        `${MISMATCH}#200005 Old ratio (3-for-2).`,
      ])
    })
  })

  const OLDER = 'Also recorded 1 older split(s) without a notice: 2026-10-05 3-for-2.'
  test.each([
    { why: 'the mr runs', failList: 'mr' as const, ctx: ctxOf(false), lines: [HEAD, RUNS_UNKNOWN] },
    { why: 'the vr runs', failList: 'vr' as const, ctx: ctxOf(false), lines: [HEAD, RUNS_UNKNOWN] },
    { why: 'the ib runs', failList: 'ib' as const, ctx: ctxOf(false), lines: [HEAD, RUNS_UNKNOWN] },
    { why: 'the runs of a plain replacement', failList: 'ib' as const, ctx: ctxOf(true, { refreshed: false }), lines: [`${REPLACED} No stored price is dated before it, so none changed.`, RUNS_UNKNOWN] },
    { why: 'the runs of an amendment', failList: 'mr' as const, ctx: ctxOf(false, { amendedFrom: AMENDED_FROM }), lines: [`${AMENDED} The record and the stored prices were corrected.`, RUNS_UNKNOWN] },
    { why: 'the runs of a split with an older one', failList: 'ib' as const, ctx: ctxOf(false, { older: [{ effectiveOn: '2026-10-05', numerator: 3, denominator: 2 }] }), lines: [HEAD, RUNS_UNKNOWN, OLDER] },
  ])('when $why cannot be listed, the head and the runs-unknown line are sent and the failure is logged', async ({ failList, ctx, lines }) => {
    const s = setup({
      failList,
      mr: [{ id: 1, name: 'Mr', ticker: 'TQQQ', status: 'active' }],
      vr: [{ id: 100001, name: 'Vr', ticker: 'TQQQ', status: 'active' }],
      ib: [{ id: 200001, name: 'Ib', ticker: 'TQQQ', status: 'active' }],
    })
    const errors = await logged(() => s.notice(SPLIT, ctx))
    expect(errors).toEqual([['[splits] split notice: the runs could not be listed:', 'TQQQ', '2026-12-08', 'Error: db-down']])
    expect(s.sent).toEqual([['c1', lines.join('\n')]])
    expect(s.rows).toEqual([{ runId: null, chatId: 'c1', text: lines.join('\n') }])
  })

  // The renderer's lines are pinned in both languages in packages/telegram/test/splits.test.ts; these are the ones it does not build or pin.
  const old = (id: number, name: string): Run => ({ ...run(id, name), createdAt: '2026-11-01 10:00:00' })
  test.each<{ why: string; opts: Opts; lines: string[] }>([
    {
      why: 'the runs-unknown line', opts: { failList: 'ib' },
      lines: ['이 종목의 런 목록을 읽지 못했습니다. 이 종목의 무한매수 런은 런 페이지에서 답하기 전까지 분할을 가정합니다.'],
    },
    {
      why: 'runs older than splitHoldFrom', opts: { hold: { from: '2026-12-09' }, mr: [old(1, 'Before the deploy')] },
      lines: ['이 분할 이전에 시작한 런 중 보류되는 런은 없습니다.'],
    },
    {
      why: 'a held run and an answer that differs, with its ratios in Korean',
      opts: { hold: { answers: { 1: [{ effectiveOn: DAY, numerator: 1, denominator: 10, kind: 'confirmed' }] } }, mr: [old(1, 'Mr'), old(2, 'Held')] },
      lines: ['MR과 VR 런은 답하기 전까지 보류됩니다: #2 Held. 텔레그램 또는 런 페이지에서 답하세요.', '#1 Mr: 답변 1대 10, 가격 제공처 기록 2대 1. 답을 확인하세요.'],
    },
  ])('in Korean: $why', async ({ opts, lines }) => {
    const s = setup({ ...opts, lang: 'ko' })
    await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(s.sent).toEqual([['c1', ['TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.', ...lines].join('\n')]])
  })
})

// main() has no seam to inject a fake recorder, so the wiring is pinned on the source: the notice first, then the IB orders step, in order.
test('main gives the split recorder the merge step first, then the MR and VR hold step, then the notice, with the allowed chats, the send and the live language, and then the IB orders step', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const merge = 'makeIbSplitMerge({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: live.lang, today: todayEt })'
  const hold = '(split, ctx) => makeSplitHoldStart(dayDeps)(split, ctx)'
  const notice = 'makeSplitNotice({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: live.lang })'
  const after = 'makeIbAfterSplit({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: live.lang, today: todayEt, fetchPriceOfToday: (ticker, date) => fetchPriceOfToday(ticker, date) })'
  expect(src).toContain(`onRecorded: inOrder('[splits] what follows a recorded split failed:', [\n      ${merge},\n      ${hold},\n      ${notice},\n      ${after},\n    ])`)
})

test('main hands what follows a split answer to the web routes and to the Telegram buttons', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toContain('const afterSplitAnswer = lateAfterSplitAnswer()')
  expect(src).toContain('today: todayEt, afterSplitAnswer: afterSplitAnswer.run })')
  expect(src).toContain('answerRefusal: (tk, k) => answerRefusal(dayDeps, tk, k),\n    afterSplitAnswer: afterSplitAnswer.run,\n  })')
})
