import { describe, expect, test } from 'bun:test'
import { promptVersion } from '@st/ingest'
import { t } from '@st/telegram/i18n'
import { makeLane } from '../src/wire/capture-lane'
import { sha256 } from '../src/domain/hash'
import { asker, hangs, QUESTION_EN, QUEUED_EN, silenced, THREE, tick } from './wire-capture-question-fixture'
import { ACCOUNT, BAND_ROWS, blackRows, grey, visionWith } from './mask-fixtures'
import { PNG_B64, staticVision } from './wire-capture-fakes'

const NOT_CHECKED_EN = 'The screenshot could not be checked for personal data, so it was not kept. Send it again.'

// A vision endpoint that answers each call (mask or read) only when the test lets it.
function gated(priv: readonly object[] | null = [ACCOUNT]) {
  const waiting: (() => void)[] = []
  const state = { started: 0, running: 0, peak: 0 }
  const fetchImpl = (async () => {
    state.started++
    state.running++
    state.peak = Math.max(state.peak, state.running)
    await new Promise<void>((resolve) => waiting.push(resolve))
    state.running--
    const content = JSON.stringify({ fills: THREE, ...(priv === null ? {} : { private: priv }) })
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) } as unknown as Response
  }) as unknown as typeof fetch
  return { fetchImpl, state, release: () => waiting.shift()?.() }
}

const say = (content: string) => (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) })) as unknown as typeof fetch

describe('a Telegram photo is masked before it is parked', () => {
  test('a Telegram photo is parked masked (the parked bytes differ from the original where the band is)', async () => {
    const original = await grey()
    const v = visionWith(THREE, [ACCOUNT])
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true, image: original })
    await a.photo(10)
    expect(a.choices).toHaveLength(1)
    const parked = a.choices[0]!
    expect(parked.image.mime).toBe('image/png')
    expect(parked.image.base64).not.toBe(original.base64)
    expect(await blackRows(parked.image.base64)).toEqual(BAND_ROWS)
    expect(parked.masked).toBe(true)
    expect(a.sent.at(-1)!.text).toBe(QUESTION_EN)
    // the mask call saw the original, and nothing else was read yet
    expect(v.images).toEqual([original.base64])
  })

  test('a photo with nothing private is parked as it came, masked false', async () => {
    const original = await grey()
    const a = await asker({ fetchImpl: visionWith(THREE, []).fetchImpl, maskScreenshots: true, image: original })
    await a.photo(10)
    expect(a.choices[0]).toMatchObject({ image: original, masked: false })
  })

  test('a mask call is a vision_calls row with purpose mask', async () => {
    const original = await grey()
    const a = await asker({ fetchImpl: visionWith(THREE, [ACCOUNT]).fetchImpl, maskScreenshots: true, image: original })
    await a.photo(10)
    const originalHash = await sha256(new TextEncoder().encode(original.base64))
    expect(a.choices[0]!.imageHash).toBe(originalHash)
    expect(a.records.calls).toHaveLength(1)
    expect(a.records.calls[0]).toMatchObject({
      purpose: 'mask', source: 'telegram', strategy: null, runId: null, model: 'vision-model', promptVersion: promptVersion(),
      outcome: 'ok', detail: null, fills: 0, imageHash: originalHash,
    })
  })

  test('the later read of a parked photo uses the masked image and the capture is masked', async () => {
    const original = await grey()
    const v = visionWith(THREE, [ACCOUNT])
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true, image: original })
    await a.photo(10)
    const parked = a.choices[0]!.image.base64
    await a.press('cs:1:m')
    expect(v.images).toEqual([original.base64, parked])
    expect(a.captures).toHaveLength(1)
    expect(a.captures[0]).toMatchObject({ masked: true })
    expect(a.records.calls.map((c) => c.purpose)).toEqual(['mask', 'read'])
    expect(a.records.calls[1]!.imageHash).toBe(a.records.calls[0]!.imageHash)
  })

  test('a pinned photo is masked before it is parked, then read at once from the masked image', async () => {
    const original = await grey()
    const v = visionWith(THREE, [ACCOUNT])
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true })
    await a.handlers.onPhoto('777', original, '#1', 10)
    expect(v.images).toHaveLength(2)
    expect(v.images[0]).toBe(original.base64)
    expect(await blackRows(v.images[1]!)).toEqual(BAND_ROWS)
    expect(a.records.calls).toMatchObject([{ purpose: 'mask', runId: 1, strategy: null }, { purpose: 'read', strategy: 'mr', runId: 1 }])
    expect(a.captures[0]).toMatchObject({ masked: true })
  })

  test('an empty read with a privacy list is a good mask call', async () => {
    const a = await asker({ fetchImpl: visionWith([], [ACCOUNT]).fetchImpl, maskScreenshots: true, image: await grey() })
    await a.photo(10)
    expect(await blackRows(a.choices[0]!.image.base64)).toEqual(BAND_ROWS)
    expect(a.choices[0]!.masked).toBe(true)
    expect(a.records.calls).toMatchObject([{ purpose: 'mask', outcome: 'ok', detail: null }])
  })

  test('the same photo sent twice, with other boxes the second time, is a duplicate the second time', async () => {
    const original = await grey()
    const v = visionWith(THREE, [ACCOUNT])
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true, image: original })
    await a.photo(10)
    await a.press('cs:1:m')
    const reads = a.records.reads.length
    v.state.priv = [{ what: 'account number', box: [100, 300, 600, 340] }]
    a.sent.length = 0
    await a.photo(11)
    await a.press('cs:2:m')
    expect(a.choices.map((c) => c.imageHash)).toEqual([a.choices[0]!.imageHash, a.choices[0]!.imageHash])
    expect(a.captures).toHaveLength(1)
    expect(a.records.reads).toHaveLength(reads)
    expect(a.sent.map((m) => m.text)).toContain(t('duplicate-capture', 'en'))
  })

  test('a photo parked before masking existed is masked by its read', async () => {
    const original = await grey()
    const v = visionWith(THREE, [ACCOUNT])
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true })
    const id = await a.repos.captureChoiceRepo.park({ chatId: '777', messageId: 5, pinnedRunId: null, image: original, receivedOn: '2026-11-10' })
    expect(a.choices[0]!.masked ?? null).toBeNull()
    await a.press(`cs:${id}:m`)
    expect(v.calls()).toBe(1)
    expect(a.captures[0]).toMatchObject({ masked: true })
  })
})

describe('a failed mask call keeps nothing', () => {
  const cases: [string, typeof fetch, string, string | null][] = [
    ['an http failure', (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch, 'http', 'http 500'],
    ['an answer with no privacy list', visionWith(THREE, undefined).fetchImpl, 'unparseable', 'no privacy answer'],
    ['an unusable answer', say('I cannot read this'), 'unparseable', 'no json'],
    ['a time-out', hangs, 'timeout', 'vision timed out'],
  ]
  for (const [name, fetchImpl, outcome, detail] of cases) {
    test(`a failed mask call parks nothing, stores nothing and sends capture-not-checked (${name})`, async () => {
      const a = await asker({ fetchImpl, maskScreenshots: true, image: await grey(), visionTimeoutMs: 20 })
      await silenced(() => a.photo(10))
      expect(a.choices).toEqual([])
      expect(a.sent).toEqual([{ chatId: '777', text: NOT_CHECKED_EN, extra: undefined }])
      expect(a.captures).toEqual([])
      expect(a.records.calls).toMatchObject([{ purpose: 'mask', outcome, detail, imageHash: expect.stringMatching(/^[0-9a-f]{64}$/) }])
      expect(a.inflight.count()).toBe(0)
      expect(t('capture-not-checked', 'en')).toBe(NOT_CHECKED_EN)
    })
  }

  test('an undecodable image is refused, not parked', async () => {
    const a = await asker({ fetchImpl: visionWith(THREE, [ACCOUNT]).fetchImpl, maskScreenshots: true, image: { base64: PNG_B64, mime: 'image/png' } })
    await a.photo(10)
    expect(a.choices).toEqual([])
    expect(a.sent.map((m) => m.text)).toEqual([NOT_CHECKED_EN])
    expect(a.records.calls).toMatchObject([{ purpose: 'mask', outcome: 'unparseable', detail: 'image could not be decoded' }])
  })

  test('a pinned photo whose mask call fails is not parked or read either', async () => {
    const v = visionWith(THREE, undefined)
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true })
    await a.handlers.onPhoto('777', await grey(), '#1', 10)
    expect(a.choices).toEqual([])
    expect(a.sent.map((m) => m.text)).toEqual([NOT_CHECKED_EN])
    expect(v.calls()).toBe(1)
  })

  test('the Korean line', async () => {
    expect(t('capture-not-checked', 'ko')).toMatch(/개인정보/)
  })

  test('vision cleared while the photo waited for its mask job is answered vision-not-configured', async () => {
    let n = 0
    const set = staticVision()
    const getVision = async () => (++n === 1 ? set() : { ...(await set()), baseUrl: null, baseUrlSource: 'none' as const, model: null, modelSource: 'none' as const })
    const v = visionWith(THREE, [ACCOUNT])
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true, image: await grey(), getVision })
    await a.photo(10)
    expect(a.choices).toEqual([])
    expect(a.sent.map((m) => m.text)).toEqual([t('vision-not-configured', 'en')])
    expect(v.calls()).toBe(0)
    expect(a.records.calls).toMatchObject([{ purpose: 'mask', outcome: 'not-configured' }])
  })

  test('vision not configured is answered first, with no mask call', async () => {
    const v = visionWith(THREE, [ACCOUNT])
    const a = await asker({ fetchImpl: v.fetchImpl, maskScreenshots: true, image: await grey(), getVision: async () => ({ baseUrl: null, baseUrlSource: 'none', model: null, modelSource: 'none', apiKey: null, apiKeySource: 'none', timeoutMs: 60_000 }) })
    await a.photo(10)
    expect(a.sent.map((m) => m.text)).toEqual([t('vision-not-configured', 'en')])
    expect(v.calls()).toBe(0)
    expect(a.records.calls.map((c) => c.purpose)).toEqual(['read'])
  })
})

describe('the mask call runs on the chat\'s lane, off the update loop', () => {
  test('the bot answers another update while a mask call runs', async () => {
    const gate = gated()
    const a = await asker({ lane: makeLane(), fetchImpl: gate.fetchImpl, maskScreenshots: true, image: await grey() })
    await a.photo(10)
    await tick(() => gate.state.started === 1)
    expect(a.choices).toHaveLength(0)
    expect(a.inflight.count()).toBe(1)
    expect(a.handlers.laneIds()).toEqual(new Set())

    // the update loop is free: the held update is answered at once, with the line that says why
    a.sent.length = 0
    expect(await a.handlers.blocked('777')).toBe(true)
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-checking', 'en')])
    expect(await a.handlers.blocked('888')).toBe(false)
    expect(gate.state.started).toBe(1)

    gate.release()
    await a.handlers.settled()
    expect(a.choices).toHaveLength(1)
    expect(a.inflight.count()).toBe(0)
    expect(a.sent.at(-1)!.text).toBe(QUESTION_EN)
  })

  test('a pinned photo being masked holds nothing: it has no question to answer first', async () => {
    const gate = gated()
    const a = await asker({ lane: makeLane(), fetchImpl: gate.fetchImpl, maskScreenshots: true, image: await grey() })
    await a.handlers.onPhoto('777', await grey(), '#1', 10)
    await tick(() => gate.state.started === 1)
    expect(await a.handlers.blocked('777')).toBe(false)
    gate.release()
    await tick(() => gate.state.started === 2)
    gate.release()
    await a.handlers.settled()
  })

  test('once the photo is parked the chat is held by its question, as before', async () => {
    const gate = gated()
    const a = await asker({ lane: makeLane(), fetchImpl: gate.fetchImpl, maskScreenshots: true, image: await grey() })
    await a.photo(10)
    await tick(() => gate.state.started === 1)
    gate.release()
    await a.handlers.settled()
    a.sent.length = 0
    expect(await a.handlers.blocked('777')).toBe(true)
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-choice-first', 'en')])
  })

  test('photos are parked in arrival order', async () => {
    const gate = gated()
    const a = await asker({ lane: makeLane(), fetchImpl: gate.fetchImpl, maskScreenshots: true, image: await grey() })
    await a.photo(10)
    await a.photo(11)
    await a.photo(12)
    await tick(() => gate.state.started === 1)
    expect(a.inflight.count()).toBe(3)
    gate.release()
    await tick(() => gate.state.started === 2)
    gate.release()
    await tick(() => gate.state.started === 3)
    gate.release()
    await a.handlers.settled()
    expect(a.choices.map((c) => c.messageId)).toEqual([10, 11, 12])
    expect(gate.state.peak).toBe(1)
    expect(a.sent.map((m) => m.text)).toEqual([QUESTION_EN, QUEUED_EN, QUEUED_EN])
    expect(a.inflight.count()).toBe(0)
  })

  test('a mask call that fails does not stop the photo behind it', async () => {
    let n = 0
    const ok = visionWith(THREE, [ACCOUNT])
    const fetchImpl = (async (...args: Parameters<typeof fetch>) => (++n === 1 ? ({ ok: false, status: 500 } as unknown as Response) : ok.fetchImpl(...args))) as unknown as typeof fetch
    const a = await asker({ lane: makeLane(), fetchImpl, maskScreenshots: true, image: await grey() })
    await silenced(async () => {
      await a.photo(10)
      await a.photo(11)
      await a.handlers.settled()
    })
    expect(a.choices.map((c) => c.messageId)).toEqual([11])
    expect(a.sent.map((m) => m.text)).toEqual([NOT_CHECKED_EN, QUESTION_EN])
  })

  test('the typing signal runs while a mask call is in flight', async () => {
    const gate = gated()
    const a = await asker({ lane: makeLane(), fetchImpl: gate.fetchImpl, maskScreenshots: true, image: await grey() })
    await a.photo(10)
    await tick(() => gate.state.started === 1)
    expect(a.typing.sent).toEqual([{ chatId: '777', action: 'typing' }])
    gate.release()
    await a.handlers.settled()
    expect(a.typing.stopped).toBe(1)
  })
})
