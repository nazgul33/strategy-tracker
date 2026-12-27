import { describe, test, expect, spyOn } from 'bun:test'
import { broadcastNotice, WEB_ONLY_CHAT_ID, type NoticeLog } from '../src/wire/broadcast'

// Checked by `tsc -b`, not at run time: `extra` cannot carry the keys the logger sets itself.
export const _extraPins: NoticeLog[] = [
  // @ts-expect-error chatId would be shadowed by the logged chat
  { kind: 'digest', extra: { chatId: 'x' } },
  // @ts-expect-error runId would be shadowed by the broadcast's run id
  { kind: 'digest', extra: { runId: 1 } },
  // @ts-expect-error part would be shadowed by the failed part number
  { kind: 'digest', extra: { part: 1 } },
  { kind: 'digest', extra: { orderId: 1 } },
]

function harness(allowedChatIds: string[], fail: { send?: string[]; insert?: string[] } = {}) {
  const rows: Array<{ runId: number | null; chatId: string; text: string }> = []
  const sent: Array<{ chatId: string; text: string }> = []
  // every send call's arguments as given, so a test can tell "no third argument" from one that is undefined
  const calls: unknown[][] = []
  const events: string[] = []
  const deps = {
    allowedChatIds,
    send: async (chatId: string, text: string, ...rest: unknown[]) => {
      calls.push([chatId, text, ...rest])
      events.push(`send:${chatId}`)
      // fail.send holds a chat id (every send to it fails) or '<chatId>:<text>' (that one message fails)
      if (fail.send?.includes(chatId) || fail.send?.includes(`${chatId}:${text}`)) throw new Error('telegram-down')
      sent.push({ chatId, text })
    },
    notificationRepo: {
      insert: async (n: { runId: number | null; chatId: string; text: string }) => {
        events.push(`insert:${n.chatId}`)
        if (fail.insert?.includes(n.chatId)) throw new Error('db-down')
        rows.push(n)
      },
    },
  }
  return { deps, rows, sent, calls, events }
}

const PARTS = { record: 'p1\n\np2', send: ['p1', 'p2'] }
const EXTRA = { reply_markup: { inline_keyboard: [[{ text: 'b', callback_data: 'x:1' }]] } }
const chatIds = (xs: Array<{ chatId: string }>) => xs.map((x) => x.chatId)
const flat = (xs: Array<{ chatId: string; text: string }>) => xs.map((x) => `${x.chatId}:${x.text}`)

describe('broadcastNotice', () => {
  test('no allowed chat: one web row, nothing sent', async () => {
    const h = harness([])
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await broadcastNotice(h.deps, null, 'hi', { kind: 'closed' })
      expect(WEB_ONLY_CHAT_ID).toBe('web')
      expect(h.rows).toEqual([{ runId: null, chatId: 'web', text: 'hi' }])
      expect(h.sent).toEqual([])
      expect(errors).not.toHaveBeenCalled()
      await broadcastNotice(h.deps, 7, PARTS, { kind: 'digest' })
      expect(h.rows.at(-1)).toEqual({ runId: 7, chatId: 'web', text: 'p1\n\np2' })
      expect(h.sent).toEqual([])
    } finally { errors.mockRestore() }
  })

  test('every chat is recorded first, then sent', async () => {
    const h = harness(['a', 'b'])
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await broadcastNotice(h.deps, 7, 'hi', { kind: 'digest' })
      expect(h.events).toEqual(['insert:a', 'insert:b', 'send:a', 'send:b'])
      expect(h.rows).toEqual([{ runId: 7, chatId: 'a', text: 'hi' }, { runId: 7, chatId: 'b', text: 'hi' }])
    } finally { errors.mockRestore() }
  })

  test('a failing send keeps the row and the other chats', async () => {
    const h = harness(['a', 'b'], { send: ['a'] })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await broadcastNotice(h.deps, 7, 'hi', { kind: 'digest' })
      expect(chatIds(h.rows)).toEqual(['a', 'b'])
      expect(chatIds(h.sent)).toEqual(['b'])
      expect(errors.mock.calls).toEqual([['notice failed:', 'digest', { runId: 7, chatId: 'a' }, 'Error: telegram-down']])
    } finally { errors.mockRestore() }
  })

  test('a failing insert still sends to that chat', async () => {
    const h = harness(['a', 'b'], { insert: ['a'] })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await broadcastNotice(h.deps, 7, 'hi', { kind: 'digest' })
      expect(chatIds(h.sent)).toEqual(['a', 'b'])
      expect(chatIds(h.rows)).toEqual(['b'])
      expect(errors.mock.calls).toEqual([['notice failed:', 'digest', { runId: 7, chatId: 'a' }, 'Error: db-down']])
    } finally { errors.mockRestore() }
  })

  test('label and extra shape the log line', async () => {
    const h = harness(['a'], { send: ['a'] })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await broadcastNotice(h.deps, 7, 'hi', { kind: 'sell-attributed', label: 'booking notice failed:', extra: { orderId: 12 } })
      expect(errors.mock.calls[0]).toEqual(['booking notice failed:', 'sell-attributed', { runId: 7, orderId: 12, chatId: 'a' }, 'Error: telegram-down'])
    } finally { errors.mockRestore() }
  })

  test('parts: one row per chat, every part sent in order', async () => {
    const h = harness(['a', 'b'])
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await broadcastNotice(h.deps, 7, PARTS, { kind: 'digest' })
      expect(h.events).toEqual(['insert:a', 'insert:b', 'send:a', 'send:a', 'send:b', 'send:b'])
      expect(h.rows).toEqual([
        { runId: 7, chatId: 'a', text: 'p1\n\np2' },
        { runId: 7, chatId: 'b', text: 'p1\n\np2' },
      ])
      expect(flat(h.sent)).toEqual(['a:p1', 'a:p2', 'b:p1', 'b:p2'])
    } finally { errors.mockRestore() }
  })

  test('a part that cannot be sent does not stop the later parts or chats', async () => {
    const h = harness(['a', 'b'], { send: ['a:p1'] })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await broadcastNotice(h.deps, 7, PARTS, { kind: 'digest' })
      expect(flat(h.sent)).toEqual(['a:p2', 'b:p1', 'b:p2'])
      expect(h.rows).toHaveLength(2)
      expect(errors.mock.calls).toEqual([['notice failed:', 'digest', { runId: 7, chatId: 'a', part: 1 }, 'Error: telegram-down']])
    } finally { errors.mockRestore() }
  })
})

describe('broadcastNotice extra', () => {
  test('`extra` goes with the last chunk only, a single chunk carries it', async () => {
    const h = harness(['a', 'b'])
    await broadcastNotice(h.deps, 7, { ...PARTS, extra: EXTRA }, { kind: 'ib-orders' })
    expect(h.calls).toEqual([['a', 'p1'], ['a', 'p2', EXTRA], ['b', 'p1'], ['b', 'p2', EXTRA]])
    expect(h.rows.map((r) => r.text)).toEqual(['p1\n\np2', 'p1\n\np2'])
    const one = harness(['a'])
    await broadcastNotice(one.deps, 7, { record: 'p1', send: ['p1'], extra: EXTRA }, { kind: 'ib-orders' })
    expect(one.calls).toEqual([['a', 'p1', EXTRA]])
  })

  test('without an extra every send has two arguments', async () => {
    const h = harness(['a'])
    await broadcastNotice(h.deps, 7, 'hi', { kind: 'digest' })
    await broadcastNotice(h.deps, 7, PARTS, { kind: 'digest' })
    await broadcastNotice(h.deps, 7, { ...PARTS, extra: undefined }, { kind: 'digest' })
    expect(h.calls).toEqual([['a', 'hi'], ['a', 'p1'], ['a', 'p2'], ['a', 'p1'], ['a', 'p2']])
  })
})

describe('broadcastNotice result', () => {
  test('counts the failures, the recorded rows and the chats that got every part', async () => {
    const cases: [string, string[], Parameters<typeof harness>[1], Parameters<typeof broadcastNotice>[2], [failed: number, recorded: number, delivered: number]][] = [
      ['all ok', ['a', 'b'], {}, 'hi', [0, 2, 2]],
      ['no allowed chat: the web row counts', [], {}, 'hi', [0, 1, 0]],
      ['one failing send still counts its row', ['a', 'b'], { send: ['a'] }, 'hi', [1, 2, 1]],
      ['every send failing', ['a', 'b'], { send: ['a', 'b'] }, 'hi', [2, 2, 0]],
      ['insert and send failing for one chat', ['a', 'b'], { insert: ['a'], send: ['a'] }, 'hi', [2, 1, 1]],
      ['every insert failing, the sends go out', ['a', 'b'], { insert: ['a', 'b'] }, 'hi', [2, 0, 2]],
      ['the web-only insert failing', [], { insert: ['web'] }, 'hi', [1, 0, 0]],
      ['the first part of two failing', ['a', 'b'], { send: ['a:p1'] }, PARTS, [1, 2, 1]],
      ['the second part of two failing', ['a', 'b'], { send: ['a:p2'] }, PARTS, [1, 2, 1]],
    ]
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const [name, allowed, fail, text, [failed, recorded, delivered]] of cases) {
        const h = harness(allowed, fail)
        expect([name, await broadcastNotice(h.deps, 7, text, { kind: 'digest' })]).toEqual([name, { failed, recorded, delivered }])
      }
    } finally { errors.mockRestore() }
  })
})
