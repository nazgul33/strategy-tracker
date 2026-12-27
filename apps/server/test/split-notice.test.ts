import { describe, test, expect } from 'bun:test'
import { HEAD, HINT, HINT_KO, logged, NONE, RUNS_UNKNOWN, setup, SPLIT, type Run } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'

describe('makeSplitNotice', () => {
  test('names the IB runs and the MR and VR runs of the ticker, active and paused only', async () => {
    const s = setup({
      hold: {},
      mr: [
        { id: 3, name: 'Mr paused', ticker: 'TQQQ', status: 'paused' },
        { id: 1, name: 'Mr active', ticker: 'TQQQ', status: 'active' },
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
        { id: 200003, name: 'Ib paused', ticker: 'TQQQ', status: 'paused' },
        { id: 200002, name: 'Ib closed', ticker: 'TQQQ', status: 'closed' },
        { id: 200001, name: 'Ib active', ticker: 'TQQQ', status: 'active' },
      ],
    })
    await s.notice(SPLIT, ctxOf(false))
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

  test('stores one notification of kind price-split with no run', async () => {
    const s = setup({ ib: [{ id: 200001, name: 'Tq', ticker: 'TQQQ', status: 'active' }] })
    await s.notice(SPLIT, ctxOf(false))
    const text = `${HEAD}\nIB runs assume it until you answer: #200001 Tq.${HINT}`
    expect(s.rows).toEqual([{ runId: null, chatId: 'c1', text }])
    expect(s.sent).toEqual([['c1', text]])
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

  test('tickers are compared trimmed and upper-cased on both sides, and the notice shows the ticker that way', async () => {
    const s = setup({
      hold: {},
      mr: [{ id: 1, name: 'Mr', ticker: ' tqqq', status: 'active' }],
      ib: [{ id: 200001, name: 'Ib', ticker: 'Tqqq ', status: 'paused' }],
    })
    await s.notice({ ...SPLIT, ticker: ' tqqq ' }, ctxOf(false))
    expect(s.sent).toEqual([['c1', [
      HEAD,
      `IB runs assume it until you answer: #200001 Ib.${HINT}`,
      'MR and VR runs on it are held until you answer: #1 Mr. Answer on Telegram or on the run\'s page.',
    ].join('\n')]])
  })

  test('a record that replaced the owner\'s split says so', async () => {
    const s = setup({ hold: {}, vr: [{ id: 100001, name: 'Vr', ticker: 'TQQQ', status: 'active' }] })
    await s.notice({ ...SPLIT, numerator: 1, denominator: 4 }, ctxOf(true))
    expect(s.sent).toEqual([['c1', [
      'TQQQ: the provider now reports a 1-for-4 split on 2026-12-08. It replaces the split entered by hand. The stored prices were refreshed.',
      'MR and VR runs on it are held until you answer: #100001 Vr. Answer on Telegram or on the run\'s page.',
    ].join('\n')]])
  })

  test('the notice in Korean', async () => {
    const s = setup({ lang: 'ko', ib: [{ id: 200001, name: 'Tq', ticker: 'TQQQ', status: 'active' }] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', [
      'TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.',
      `IB 런은 답하기 전까지 분할을 가정합니다: #200001 Tq.${HINT_KO}`,
    ].join('\n')]])
  })

  describe('the IB runs by their answer for the split day', () => {
    const ib = (id: number, name: string, status = 'active'): Run => ({ id, name, ticker: 'TQQQ', status })
    const DAY = SPLIT.effectiveOn
    const ASSUME = 'IB runs assume it until you answer: '
    const KEEP = 'IB runs that already have an answer for that day keep it: '
    const MISMATCH = 'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: '

    test('no answer, an answer that stands, and a split answer with another ratio each get their line, in that order', async () => {
      const s = setup({
        hold: {},
        mr: [{ id: 1, name: 'Mr', ticker: 'TQQQ', status: 'active' }],
        ib: [ib(200006, 'Same ratio'), ib(200005, 'Other ratio', 'paused'), ib(200004, 'Denied'), ib(200003, 'Fixed'), ib(200002, 'Closed', 'closed'), ib(200001, 'Open')],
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
        ib: [ib(200001, 'Cash'), ib(200002, 'Day off'), ib(200003, 'Newest')],
        corrections: {
          200001: [{ id: 1, kind: 'cash', effectiveOn: DAY }],
          200002: [{ id: 2, kind: 'none', effectiveOn: '2026-12-07' }, { id: 3, kind: 'split', effectiveOn: '2026-12-09', ratioNum: 3, ratioDen: 1 }],
          200003: [{ id: 4, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 1 }, { id: 5, kind: 'none', effectiveOn: DAY }],
        },
      })
      await s.notice(SPLIT, ctxOf(false))
      expect(s.sent).toEqual([['c1', [HEAD, `${ASSUME}#200001 Cash, #200002 Day off.${HINT}`, `${KEEP}#200003 Newest.`].join('\n')]])
    })

    test('answered runs alone: neither the assume line nor the none line', async () => {
      const s = setup({ ib: [ib(200001, 'Fixed')], corrections: { 200001: [{ id: 1, kind: 'manual', effectiveOn: DAY }] } })
      await s.notice(SPLIT, ctxOf(false))
      expect(s.sent).toEqual([['c1', `${HEAD}\n${KEEP}#200001 Fixed.`]])
    })

    test('the run that entered a 3-for-2 split by hand is named with its ratio when the provider\'s 2-for-1 replaces it', async () => {
      const s = setup({
        ib: [ib(200001, 'Entered'), ib(200002, 'Sibling')],
        corrections: { 200001: [{ id: 1, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2 }] },
      })
      await s.notice(SPLIT, ctxOf(true))
      expect(s.sent).toEqual([['c1', [
        'TQQQ: the provider now reports a 2-for-1 split on 2026-12-08. It replaces the split entered by hand. The stored prices were refreshed.',
        `${ASSUME}#200002 Sibling.${HINT}`,
        `${MISMATCH}#200001 Entered (3-for-2).`,
      ].join('\n')]])
    })

    test('a run whose corrections cannot be read is listed as assuming, and the failure is logged', async () => {
      const s = setup({
        ib: [ib(200001, 'Unread'), ib(200002, 'Fixed')],
        corrections: { 200001: [{ id: 1, kind: 'none', effectiveOn: DAY }], 200002: [{ id: 2, kind: 'manual', effectiveOn: DAY }] },
        failCorrections: 200001,
      })
      const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
      expect(errors).toEqual([['[splits] split notice: the corrections of an IB run could not be read:', 200001, 'TQQQ', '2026-12-08', 'Error: db-down']])
      expect(s.sent).toEqual([['c1', [HEAD, `${ASSUME}#200001 Unread.${HINT}`, `${KEEP}#200002 Fixed.`].join('\n')]])
    })

    test('the three lines in Korean', async () => {
      const s = setup({
        lang: 'ko', ib: [ib(200001, 'Open'), ib(200002, 'Fixed'), ib(200003, 'Other ratio')],
        corrections: { 200002: [{ id: 1, kind: 'manual', effectiveOn: DAY }], 200003: [{ id: 2, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2 }] },
      })
      await s.notice(SPLIT, ctxOf(false))
      expect(s.sent[0]![1].split('\n').slice(1)).toEqual([
        `IB 런은 답하기 전까지 분할을 가정합니다: #200001 Open.${HINT_KO}`,
        '그날에 이미 답이 있는 IB 런은 그 답을 유지합니다: #200002 Fixed.',
        '다른 비율로 답한 IB 런이 있습니다. 답을 취소하고 다시 답하거나 수량과 가격을 수정하세요: #200003 Other ratio (3-for-2).',
      ])
    })
  })

  for (const strategy of ['mr', 'vr', 'ib'] as const) {
    test(`when the ${strategy} runs cannot be listed, the head line and the runs-unknown line are sent and the failure is logged`, async () => {
      const s = setup({
        failList: strategy,
        mr: [{ id: 1, name: 'Mr', ticker: 'TQQQ', status: 'active' }],
        vr: [{ id: 100001, name: 'Vr', ticker: 'TQQQ', status: 'active' }],
        ib: [{ id: 200001, name: 'Ib', ticker: 'TQQQ', status: 'active' }],
      })
      const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
      expect(errors).toEqual([['[splits] split notice: the runs could not be listed:', 'TQQQ', '2026-12-08', 'Error: db-down']])
      expect(s.sent).toEqual([['c1', `${HEAD}\n${RUNS_UNKNOWN}`]])
      expect(s.rows).toEqual([{ runId: null, chatId: 'c1', text: `${HEAD}\n${RUNS_UNKNOWN}` }])
    })
  }

  test('the runs-unknown line in Korean', async () => {
    const s = setup({ lang: 'ko', failList: 'ib' })
    await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(s.sent).toEqual([['c1', [
      'TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.',
      '이 종목의 런 목록을 읽지 못했습니다. 이 종목의 무한매수 런은 런 페이지에서 답하기 전까지 분할을 가정합니다.',
    ].join('\n')]])
  })
})

// main() has no seam to inject a fake recorder, so the wiring is pinned on the source: the notice first, then the IB orders step, in order.
test('main gives the split recorder the merge step first, then the MR and VR hold step, then the notice, with the allowed chats, the send and the live language, and then the IB orders step', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const merge = 'makeIbSplitMerge({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: live.lang, today: todayEt })'
  const hold = '(split, ctx) => makeSplitHoldStart(dayDeps)(split, ctx)'
  const notice = 'makeSplitNotice({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: live.lang })'
  const after = 'makeIbAfterSplit({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: live.lang, today: todayEt, fetchPreMarketPrice: (ticker, date) => fetchPreMarketPrice(ticker, date) })'
  expect(src).toContain(`onRecorded: inOrder('[splits] what follows a recorded split failed:', [\n      ${merge},\n      ${hold},\n      ${notice},\n      ${after},\n    ])`)
})

test('main hands what follows a split answer to the web routes and to the Telegram buttons', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toContain('const afterSplitAnswer = lateAfterSplitAnswer()')
  expect(src).toContain('today: todayEt, afterSplitAnswer: afterSplitAnswer.run })')
  expect(src).toContain('answerRefusal: (tk, k) => answerRefusal(dayDeps, tk, k),\n    afterSplitAnswer: afterSplitAnswer.run,\n  })')
})
