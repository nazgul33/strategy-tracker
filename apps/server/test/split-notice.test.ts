import { describe, test, expect, spyOn } from 'bun:test'
import { makeSplitNotice } from '../src/wire/split-notice'

interface Run { id: number; name: string; ticker: string; status: string }

const SPLIT = { ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }
const HEAD = 'TQQQ: the provider reports a 2-for-1 split on 2026-12-08. The stored prices were refreshed.'
const NONE = 'No active or paused run trades it.'

function setup(o: { mr?: Run[]; vr?: Run[]; ib?: Run[]; chats?: string[]; lang?: 'en' | 'ko'; failList?: 'mr' | 'vr' | 'ib'; failSend?: boolean } = {}) {
  const rows: { runId: number | null; chatId: string; text: string }[] = []
  const sent: [string, string][] = []
  const list = (strategy: 'mr' | 'vr' | 'ib') => async (): Promise<Run[]> => {
    if (o.failList === strategy) throw new Error('db-down')
    return o[strategy] ?? []
  }
  const notice = makeSplitNotice({
    repos: {
      runRepo: { list: list('mr') },
      vrRunRepo: { list: list('vr') },
      ibRunRepo: { list: list('ib') },
      notificationRepo: { insert: async (n) => { rows.push(n) } },
    },
    allowedChatIds: o.chats ?? ['c1'],
    send: async (chatId, text) => {
      if (o.failSend) throw new Error('telegram-down')
      sent.push([chatId, text])
    },
    lang: o.lang ?? 'en',
  })
  return { notice, rows, sent }
}

/** Runs `fn` with console.error captured, and answers what was logged. */
async function logged(fn: () => Promise<void>): Promise<unknown[][]> {
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    await fn()
    return errors.mock.calls.map((c) => [...c])
  } finally {
    errors.mockRestore()
  }
}

describe('makeSplitNotice', () => {
  test('names the IB runs and the MR and VR runs of the ticker, active and paused only', async () => {
    const s = setup({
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
    await s.notice(SPLIT, false)
    expect(s.sent).toEqual([['c1', [
      HEAD,
      'IB runs assume it until you answer: #200001 Ib active, #200003 Ib paused.',
      'MR and VR runs are not adjusted for splits; check their books: #1 Mr active, #3 Mr paused, #100001 Vr active.',
    ].join('\n')]])
  })

  test('a ticker nobody trades gets the none line', async () => {
    const s = setup({
      mr: [{ id: 1, name: 'Mr', ticker: 'SOXL', status: 'active' }],
      vr: [{ id: 100001, name: 'Vr', ticker: 'TQQQ', status: 'closed' }],
      ib: [{ id: 200001, name: 'Ib', ticker: 'TQQQM', status: 'active' }],
    })
    await s.notice(SPLIT, false)
    expect(s.sent).toEqual([['c1', `${HEAD}\n${NONE}`]])
  })

  test('stores one notification of kind price-split with no run', async () => {
    const s = setup({ ib: [{ id: 200001, name: 'Tq', ticker: 'TQQQ', status: 'active' }] })
    await s.notice(SPLIT, false)
    const text = `${HEAD}\nIB runs assume it until you answer: #200001 Tq.`
    expect(s.rows).toEqual([{ runId: null, chatId: 'c1', text }])
    expect(s.sent).toEqual([['c1', text]])
  })

  test('a send that fails is logged under the kind price-split, and the notification stays stored', async () => {
    const s = setup({ failSend: true })
    const errors = await logged(() => s.notice(SPLIT, false))
    expect(errors).toEqual([['notice failed:', 'price-split', { runId: null, chatId: 'c1' }, 'Error: telegram-down']])
    expect(s.rows).toEqual([{ runId: null, chatId: 'c1', text: `${HEAD}\n${NONE}` }])
  })

  test('every allowed chat gets the message and its own notification; with no chat the notice is stored for the web', async () => {
    const two = setup({ chats: ['c1', 'c2'] })
    await two.notice(SPLIT, false)
    expect(two.sent.map(([chatId]) => chatId)).toEqual(['c1', 'c2'])
    expect(two.rows.map((r) => [r.runId, r.chatId])).toEqual([[null, 'c1'], [null, 'c2']])

    const web = setup({ chats: [] })
    await web.notice(SPLIT, false)
    expect(web.sent).toEqual([])
    expect(web.rows).toEqual([{ runId: null, chatId: 'web', text: `${HEAD}\n${NONE}` }])
  })

  test('tickers are compared trimmed and upper-cased on both sides, and the notice shows the ticker that way', async () => {
    const s = setup({
      mr: [{ id: 1, name: 'Mr', ticker: ' tqqq', status: 'active' }],
      ib: [{ id: 200001, name: 'Ib', ticker: 'Tqqq ', status: 'paused' }],
    })
    await s.notice({ ...SPLIT, ticker: ' tqqq ' }, false)
    expect(s.sent).toEqual([['c1', [
      HEAD,
      'IB runs assume it until you answer: #200001 Ib.',
      'MR and VR runs are not adjusted for splits; check their books: #1 Mr.',
    ].join('\n')]])
  })

  test('a record that replaced the owner\'s split says so', async () => {
    const s = setup({ vr: [{ id: 100001, name: 'Vr', ticker: 'TQQQ', status: 'active' }] })
    await s.notice({ ...SPLIT, numerator: 1, denominator: 4 }, true)
    expect(s.sent).toEqual([['c1', [
      'TQQQ: the provider now reports a 1-for-4 split on 2026-12-08. It replaces the split entered by hand. The stored prices were refreshed.',
      'MR and VR runs are not adjusted for splits; check their books: #100001 Vr.',
    ].join('\n')]])
  })

  test('the notice in Korean', async () => {
    const s = setup({ lang: 'ko', ib: [{ id: 200001, name: 'Tq', ticker: 'TQQQ', status: 'active' }] })
    await s.notice(SPLIT, false)
    expect(s.sent).toEqual([['c1', [
      'TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.',
      'IB 런은 답하기 전까지 분할을 가정합니다: #200001 Tq.',
    ].join('\n')]])
  })

  for (const strategy of ['mr', 'vr', 'ib'] as const) {
    test(`when the ${strategy} runs cannot be listed, the head line is sent alone and the failure is logged`, async () => {
      const s = setup({
        failList: strategy,
        mr: [{ id: 1, name: 'Mr', ticker: 'TQQQ', status: 'active' }],
        vr: [{ id: 100001, name: 'Vr', ticker: 'TQQQ', status: 'active' }],
        ib: [{ id: 200001, name: 'Ib', ticker: 'TQQQ', status: 'active' }],
      })
      const errors = await logged(() => s.notice(SPLIT, false))
      expect(errors).toEqual([['split notice: the runs could not be listed:', 'TQQQ', '2026-12-08', 'Error: db-down']])
      expect(s.sent).toEqual([['c1', HEAD]])
      expect(s.rows).toEqual([{ runId: null, chatId: 'c1', text: HEAD }])
    })
  }
})

// main() has no seam to inject a fake recorder, so the wiring is pinned on the source.
test('main gives the split recorder the notice, with the allowed chats, the send and the bot\'s language', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  expect(src).toContain('onRecorded: makeSplitNotice({ repos, allowedChatIds: tg?.allowedChatIds ?? [], send, lang: digestLang })')
})
