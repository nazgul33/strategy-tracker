import { describe, expect, test } from 'bun:test'
import { makeCaptureRouting, type CaptureEvent } from '../src/wire/capture-route'
import { sha256 } from '../src/domain/hash'
import { activeRun, makeCaptureFakes, PNG_B64, staticVision } from './wire-capture-fakes'
import { BAND_ROWS, blackRows, grey, visionWith, type Img } from './mask-fixtures'

const FILL = { side: 'buy', ticker: 'NVDA', shares: 10, price: '180.50', date: '2026-11-10' }

// The routing core over a vision endpoint that reads one fill and this account answer; the stored images are recorded.
function setup(shown: boolean | null | undefined, over: { maskScreenshots?: boolean } = {}) {
  const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
  const stored: { captureId: number; mime: string; bytes: Buffer }[] = []
  fakes.repos.captureImageRepo.insertIgnore = async (row) => { stored.push({ captureId: row.captureId, mime: row.mime, bytes: Buffer.from(row.bytes) }); return true }
  const vision = visionWith([FILL], shown)
  const route = makeCaptureRouting({
    repos: fakes.repos, getVision: staticVision(), today: () => '2026-11-10', fetchImpl: vision.fetchImpl, maskScreenshots: true, ...over,
  })
  const events: CaptureEvent[] = []
  const upload = (image: Img, extra: { arrivedMasked?: boolean; imageHash?: string } = {}) =>
    route({ image, pinnedRunId: null, strategy: 'mr', source: 'web', ...extra }, async (e) => { events.push(e) })
  return { ...fakes, stored, vision, events, upload }
}

describe('the read\'s account answer masks the top band before a screenshot is stored', () => {
  test('the web upload stores the masked image and sets masked', async () => {
    const s = setup(true)
    const original = await grey('png')
    await s.upload(original)
    expect(s.events.map((e) => e.type)).toEqual(['outcome'])
    expect(s.stored).toHaveLength(1)
    const stored = s.stored[0]!
    expect(stored.mime).toBe('image/png')
    expect(stored.bytes.toString('base64')).not.toBe(original.base64)
    expect(await blackRows(stored.bytes.toString('base64'))).toEqual(BAND_ROWS)
    expect(s.captures.map((c) => c.masked)).toEqual([true])
  })

  test('a JPEG keeps its type', async () => {
    const s = setup(true)
    await s.upload(await grey('jpeg'))
    expect(s.stored[0]!.mime).toBe('image/jpeg')
    expect(await blackRows(s.stored[0]!.bytes.toString('base64'))).toEqual(BAND_ROWS)
  })

  test('no account on the screenshot: it is stored as it came and masked stays false', async () => {
    const s = setup(false)
    const original = await grey('png')
    await s.upload(original)
    expect(s.stored.map((x) => x.bytes.toString('base64'))).toEqual([original.base64])
    expect(s.captures.map((c) => c.masked ?? false)).toEqual([false])
  })

  test('the read\'s record and the capture carry the hash of what arrived, not of the masked bytes', async () => {
    const s = setup(true)
    const original = await grey('png')
    await s.upload(original)
    const hash = await sha256(new TextEncoder().encode(original.base64))
    expect(s.records.calls[0]).toMatchObject({ purpose: 'read', outcome: 'ok', imageHash: hash })
    expect(s.captures[0]!.imageHash).toBe(hash)
  })

  test('the same screenshot twice with another answer is a duplicate the second time, with no reads', async () => {
    const s = setup(true)
    const original = await grey('png')
    await s.upload(original)
    const readsAfterFirst = s.records.reads.length
    s.vision.state.shown = false
    await s.upload(original)
    expect(s.events.map((e) => (e.type === 'outcome' ? e.outcome : e.type))).toEqual([expect.objectContaining({ pending: expect.any(Array) }), 'duplicate'])
    expect(s.captures).toHaveLength(1)
    expect(s.stored).toHaveLength(1)
    expect(s.records.reads).toHaveLength(readsAfterFirst)
    expect(s.records.calls.map((c) => c.imageHash)).toEqual([s.captures[0]!.imageHash, s.captures[0]!.imageHash])
  })

  test('a re-read onto a reused capture whose image was dropped sets masked from the new image; a kept image keeps its flag', async () => {
    const s = setup(true)
    const original = await grey('png')
    await s.upload(original)
    expect(s.captures.map((c) => c.masked)).toEqual([true])
    // the decision is made and the stored image dropped: the next read takes the capture again
    for (const p of s.pending) p.status = 'rejected'
    s.vision.state.shown = false
    s.stored.length = 0
    await s.upload(original)
    expect(s.captures).toHaveLength(1)
    expect(s.stored).toHaveLength(1)
    expect(s.captures.map((c) => c.masked)).toEqual([false])
  })

  test('a re-read whose image bytes are not written (the first bytes win) leaves masked as it was', async () => {
    const s = setup(true)
    const original = await grey('png')
    await s.upload(original)
    for (const p of s.pending) p.status = 'rejected'
    s.vision.state.shown = false
    s.repos.captureImageRepo.insertIgnore = async () => false
    await s.upload(original)
    expect(s.captures.map((c) => c.masked)).toEqual([true])
  })

  test('a hash the caller computed from what arrived is the one every record carries', async () => {
    const s = setup(true)
    await s.upload(await grey('png'), { arrivedMasked: false, imageHash: 'f'.repeat(64) })
    expect(s.records.calls[0]!.imageHash).toBe('f'.repeat(64))
    expect(s.captures[0]!.imageHash).toBe('f'.repeat(64))
  })

  test('an undecodable image is refused, not stored', async () => {
    const s = setup(true)
    await s.upload({ base64: PNG_B64, mime: 'image/png' })
    expect(s.events).toEqual([{ type: 'not-checked' }])
    expect(s.stored).toEqual([])
    expect(s.captures).toEqual([])
    expect(s.pending).toEqual([])
    expect(s.records.reads).toEqual([])
  })

  test('a read with no privacy answer is refused, not stored', async () => {
    for (const shown of [undefined, null]) {
      const s = setup(shown)
      await s.upload(await grey('png'))
      expect(s.events).toEqual([{ type: 'not-checked' }])
      expect(s.stored).toEqual([])
      expect(s.captures).toEqual([])
      expect(s.pending).toEqual([])
    }
  })

  test('a screenshot refused for a missing privacy answer is recorded as an unparseable read, like the mask call', async () => {
    const s = setup(undefined)
    await s.upload(await grey('png'))
    expect(s.records.calls).toMatchObject([{ purpose: 'read', outcome: 'unparseable', detail: 'no privacy answer', fills: 0, source: 'web', strategy: 'mr' }])
  })

  test('an image that cannot be decoded is recorded as an unparseable read too', async () => {
    const s = setup(true)
    await s.upload({ base64: PNG_B64, mime: 'image/png' })
    expect(s.records.calls).toMatchObject([{ purpose: 'read', outcome: 'unparseable', detail: 'image could not be decoded', fills: 0 }])
  })

  test('a photo that arrived masked and a read that says no account is shown: stored as it is, masked stays true', async () => {
    const s = setup(false)
    const arrived = await grey('png')
    await s.upload(arrived, { arrivedMasked: true })
    expect(s.events.map((e) => e.type)).toEqual(['outcome'])
    expect(s.stored.map((x) => x.bytes.toString('base64'))).toEqual([arrived.base64])
    expect(s.captures.map((c) => c.masked)).toEqual([true])
  })

  test('a photo that arrived masked is stored as it is when the read gives no answer', async () => {
    const s = setup(undefined)
    const arrived = await grey('png')
    await s.upload(arrived, { arrivedMasked: true })
    expect(s.events.map((e) => e.type)).toEqual(['outcome'])
    expect(s.stored.map((x) => x.bytes.toString('base64'))).toEqual([arrived.base64])
    expect(s.captures.map((c) => c.masked)).toEqual([true])
  })

  test('a photo that arrived masked gets the top band from the read as well', async () => {
    const s = setup(true)
    await s.upload(await grey('png'), { arrivedMasked: false })
    expect(await blackRows(s.stored[0]!.bytes.toString('base64'))).toEqual(BAND_ROWS)
    expect(s.captures.map((c) => c.masked)).toEqual([true])
  })

  test('a photo that arrived masked and cannot be decoded for the read\'s band is refused', async () => {
    const s = setup(true)
    await s.upload({ base64: PNG_B64, mime: 'image/png' }, { arrivedMasked: true })
    expect(s.events).toEqual([{ type: 'not-checked' }])
    expect(s.stored).toEqual([])
  })

  test('a photo that arrived with no band to apply keeps masked false', async () => {
    const s = setup(undefined)
    await s.upload(await grey('png'), { arrivedMasked: false })
    expect(s.captures.map((c) => c.masked ?? false)).toEqual([false])
  })

  test('with the switch off (tests of other things) nothing is masked or refused', async () => {
    const s = setup(undefined, { maskScreenshots: false })
    await s.upload({ base64: PNG_B64, mime: 'image/png' })
    expect(s.events.map((e) => e.type)).toEqual(['outcome'])
    expect(s.stored).toHaveLength(1)
  })

  test('a failed read stores nothing and is not a privacy refusal', async () => {
    const s = setup(true)
    s.vision.fetchImpl = (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch
    const route = makeCaptureRouting({ repos: s.repos, getVision: staticVision(), today: () => '2026-11-10', fetchImpl: s.vision.fetchImpl, maskScreenshots: true })
    const events: CaptureEvent[] = []
    await route({ image: await grey('png'), pinnedRunId: null, strategy: 'mr' }, async (e) => { events.push(e) })
    expect(events.map((e) => e.type)).toEqual(['bad-extract'])
    expect(s.stored).toEqual([])
  })
})

describe('MR\'s per-run copies of one screenshot all come from the masked bytes', () => {
  test('two MR runs of two tickers share one masked image', async () => {
    const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA'), activeRun(2, 'AAPL')] })
    const stored: Buffer[] = []
    fakes.repos.captureImageRepo.insertIgnore = async (row) => { stored.push(Buffer.from(row.bytes)); return true }
    const vision = visionWith([FILL, { ...FILL, ticker: 'AAPL', shares: 5, price: '210.25' }], true)
    const route = makeCaptureRouting({ repos: fakes.repos, getVision: staticVision(), today: () => '2026-11-10', fetchImpl: vision.fetchImpl, maskScreenshots: true })
    await route({ image: await grey('png'), pinnedRunId: null, strategy: 'mr' }, async () => {})
    expect(stored).toHaveLength(2)
    for (const bytes of stored) expect(await blackRows(bytes.toString('base64'))).toEqual(BAND_ROWS)
    expect(fakes.captures.map((c) => c.masked)).toEqual([true, true])
    expect(fakes.captures[0]!.imageHash).toBe(fakes.captures[1]!.imageHash)
  })
})
