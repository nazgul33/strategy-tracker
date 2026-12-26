import { describe, test, expect, spyOn } from 'bun:test'
import { readdirSync } from 'node:fs'
import { t } from '@st/telegram/i18n'
import { makeCaptureHandlers, type CaptureDeps } from '../src/wire/capture'
import { makeInlineLane } from '../src/wire/capture-lane'
import { makeFakes } from './http-fakes'
import { LEAK_KEY, keyEchoFetch, keyParts, staticVision } from './wire-capture-fakes'

const IMAGE = { base64: 'aGVsbG8=', mime: 'image/png' }
const ADVICE_EN = t('capture-vision-setup-advice', 'en')
const TEXT = [
  'The vision service did not accept the request.',
  'In use: model m (env), URL https://vision.example/v1 (env), key (env).',
  ADVICE_EN,
  'Original error: http 500',
].join('\n')
// The vision endpoint answers 500, so the extract fails with detail 'http 500'.
const vision500 = (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch

// events lists every insert and send in the order they happened, as 'insert:<chatId>' / 'send:<chatId>'.
function setup(over: Partial<CaptureDeps> = {}) {
  const f = makeFakes()
  const events: string[] = []
  const sent: string[] = []
  const insert = f.repos.notificationRepo.insert
  f.repos.notificationRepo.insert = async (n) => { events.push(`insert:${n.chatId}`); await insert(n) }
  const questions: string[] = []
  const handlers = makeCaptureHandlers({ maskScreenshots: false,
    lane: makeInlineLane(),
    repos: f.repos,
    getVision: staticVision({ model: 'm', apiKey: 'k' }),
    today: () => '2026-11-10',
    allowedChatIds: ['111', '222'],
    fetchImpl: vision500,
    ...over,
    send: async (chatId, text, extra) => {
      const keyboard = (extra?.reply_markup as { inline_keyboard: { callback_data: string }[][] } | undefined)?.inline_keyboard[0]
      // the question about an un-pinned photo is part of sending one, not of what these tests are about
      if (keyboard?.[0]?.callback_data.startsWith('cs:')) { questions.push(keyboard[0].callback_data); return }
      if (over.send) return over.send(chatId, text, extra)
      events.push(`send:${chatId}`); sent.push(text)
    },
  })
  // sends an un-pinned photo and answers its question for mean reversion
  async function photo(): Promise<void> {
    await handlers.onPhoto('777', IMAGE)
    const id = /^cs:(\d+):m$/.exec(questions.pop() ?? '')?.[1]
    if (!id) throw new Error('the photo was not asked about')
    await handlers.onChoice('777', `cs:${id}:m`)
  }
  return { f, handlers, events, sent, photo }
}
const rows = (f: ReturnType<typeof makeFakes>) => f.notifications.map((n) => [n.runId, n.chatId, n.text])

describe('could not read fills replies', () => {
  test('a failed extract is recorded first, then sent, to the asking chat only', async () => {
    const { f, events, sent, photo } = setup()
    await photo()
    expect(events).toEqual(['insert:777', 'send:777'])
    expect(rows(f)).toEqual([[null, '777', TEXT]])
    expect(sent).toEqual([TEXT])
  })

  test('Telegram refusing the reply: the row is kept and the handler resolves', async () => {
    const { f, photo } = setup({ send: async () => { throw new Error('telegram-down') } })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await photo()
      expect(rows(f)).toEqual([[null, '777', TEXT]])
      expect(errors.mock.calls).toEqual([['notice failed:', 'capture-bad-extract', { runId: null, chatId: '777' }, 'Error: telegram-down']])
    } finally {
      errors.mockRestore()
    }
  })

  test('the database refusing the row: the reply is still sent and the handler resolves', async () => {
    const { f, photo, sent } = setup()
    f.repos.notificationRepo.insert = async () => { throw new Error('db-down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await photo()
      expect(sent).toEqual([TEXT])
      expect(rows(f)).toEqual([])
      expect(errors.mock.calls).toEqual([['notice failed:', 'capture-bad-extract', { runId: null, chatId: '777' }, 'Error: db-down']])
    } finally {
      errors.mockRestore()
    }
  })

  test('the reply is recorded in Korean when the bot speaks Korean', async () => {
    const { f, photo } = setup({ lang: 'ko' })
    await photo()
    expect(rows(f)).toEqual([[null, '777', [
      '비전 서비스가 요청을 받아들이지 않았습니다.',
      '사용 중: 모델 m (환경변수), URL https://vision.example/v1 (환경변수), 키 (환경변수).',
      '스크린샷 문제가 아니라 비전 설정 문제입니다.',
      '원본 오류: http 500',
    ].join('\n')]])
  })

  test('the key value never reaches a reply, a notice or a log line', async () => {
    const leaky = { getVision: staticVision({ model: 'm', apiKey: LEAK_KEY, apiKeySource: 'settings' }), fetchImpl: keyEchoFetch }
    const { f, photo, sent } = setup(leaky)
    f.repos.notificationRepo.insert = async () => { throw new Error('db-down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    const logs = spyOn(console, 'log').mockImplementation(() => {})
    const warns = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await photo()
      expect(errors.mock.calls.length).toBeGreaterThan(0)
      expect(keyParts(JSON.stringify(sent))).toEqual([])
      expect(keyParts(JSON.stringify(f.notifications))).toEqual([])
      expect(keyParts(JSON.stringify(errors.mock.calls))).toEqual([])
      expect(keyParts(JSON.stringify(logs.mock.calls))).toEqual([])
      expect(keyParts(JSON.stringify(warns.mock.calls))).toEqual([])
      expect(sent[0]!.split('\n')[0]).toBe('The vision service did not accept the request.')
      expect(sent[0]!.split('\n')[3]).toBe('Original error: http 401: Incorrect API key provided: sk-L....9c2e; masked sk-LEA*********9c2e')
      expect(sent[0]).toContain('key (Settings)')
    } finally {
      errors.mockRestore()
      logs.mockRestore()
      warns.mockRestore()
    }

    const stored = setup(leaky)
    await stored.photo()
    expect(rows(stored.f).length).toBe(1)
    expect(keyParts(JSON.stringify(rows(stored.f)))).toEqual([])
  })

  // The empty strategy group and the 'rejected' outcome cannot be reached through the handlers
  // (see extractFills and ingestMrCapture), so their wiring is pinned on the source of both
  // wire/capture-route.ts (which emits bad-extract) and the other wire/capture*.ts and wire/mr-capture*.ts files (which reply to it), scanned together.
  test('every "could not read fills" reply goes through the one recording helper', async () => {
    const wireDir = new URL('../src/wire/', import.meta.url)
    const replyFiles = readdirSync(wireDir)
      .filter((f) => /^(mr-)?capture.*\.ts$/.test(f) && f !== 'capture-route.ts' && f !== 'capture-bad-extract-message.ts')
      .sort()
    expect(replyFiles).toContain('mr-capture-confirm.ts')
    expect(replyFiles).toContain('mr-capture-pending-message.ts')
    const src = (await Promise.all(replyFiles.map((f) => Bun.file(new URL(f, wireDir)).text()))).join('\n')
    const core = await Bun.file(new URL('../src/wire/capture-route.ts', import.meta.url)).text()
    const msg = await Bun.file(new URL('../src/wire/capture-bad-extract-message.ts', import.meta.url)).text()
    expect(src.match(/badExtractMessage\(/g)).toHaveLength(1)
    expect(src.match(/t\('capture-bad-extract/g)).toBeNull()
    expect(src.match(/await tellBadExtract\(chatId, /g)).toHaveLength(2)
    expect(src.match(/await tellBadExtract\(chatId, event, extra\)/g)).toHaveLength(1)
    expect(src.match(/await tellBadExtract\(chatId, \{ type: 'bad-extract', reason: 'empty', detail: 'no fills recognized' \}, extra\)/g)).toHaveLength(1)
    expect(msg.match(/t\('capture-bad-extract-/g)).toHaveLength(4)
    expect(msg.match(/t\('capture-vision-original-error'/g)).toHaveLength(1)
    expect(core.match(/emit\(badExtract\(/g)).toHaveLength(2)
    expect(core.match(/emit\(badExtract\(extract\.reason, extract\.detail, /g)).toHaveLength(1)
    expect(core.match(/emit\(badExtract\('empty', 'no fills recognized', /g)).toHaveLength(1)
    expect(core.match(/emit\(\{ type: 'bad-extract'/g)).toBeNull()
    expect(core).not.toContain('capture-bad-extract')
  })
})
