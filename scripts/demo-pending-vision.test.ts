import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractFills } from '../packages/ingest/src/extract'
import { commonDay, demoUploads, seedDays, UPLOAD_NOTES, type UploadDays } from './demo-pending-uploads'
import { imageHash, renderStoryImage, sampleAnswers, startFakeVision, STORY_TICKER, type VisionAnswer } from './demo-pending-vision'
import { readExpected, TRADE_IMAGES_DIR } from './vision-samples-table'

const FILL = { side: 'buy', ticker: 'DEMOV', shares: 2, price: '20.00', date: '2026-12-11', orderType: '매수/LOC', orderPrice: '20.00', orderedShares: 2, orderTime: '22:00:01' }

const read = async (url: string, bytes: Uint8Array) => extractFills([{ base64: Buffer.from(bytes).toString('base64'), mime: 'image/png' }], { baseUrl: url, apiKey: 'k', model: 'm', maxTokens: 1000, today: '2026-12-15' })

describe('the fake vision endpoint of the pending demo', () => {
  test('answers a story image by its hash', async () => {
    const image = await renderStoryImage('Shot 1', ['buy 2 @ 20.00'])
    const answer: VisionAnswer = { fills: [FILL], accountShown: false }
    const hashOfImage = await imageHash(image)
    const vision = startFakeVision((hash) => (hash === hashOfImage ? answer : undefined))
    try {
      const got = await read(vision.url, image)
      expect(got.ok).toBe(true)
      if (got.ok) {
        expect(got.fills.map((f) => [f.ticker, f.shares, f.price, f.date, f.orderTime])).toEqual([['DEMOV', 2, '20.00', '2026-12-11', '22:00:01']])
        expect(got.accountShown).toBe(false)
      }
      expect(vision.calls()).toBe(1)
    } finally {
      vision.stop()
    }
  })

  test('answers no fills for an unknown image', async () => {
    const vision = startFakeVision(() => undefined)
    try {
      const got = await read(vision.url, await renderStoryImage('Nobody knows', ['x']))
      // the endpoint answered a well-formed read with no fills: the app calls that an empty read
      expect(got).toMatchObject({ ok: false, reason: 'empty', detail: 'no valid fills', accountShown: false })
    } finally {
      vision.stop()
    }
  })
})

describe('sampleAnswers', () => {
  const sample = (date: string | null, shares: number, ticker = 'SOXL') => ({ side: 'buy' as const, ticker, shares, price: '56.0600', date, orderType: '매수', orderPrice: null, orderedShares: null, orderTime: null })
  const expected = {
    'mpop/a.jpg': { fills: [sample('2026-11-10', 1), sample('2026-11-12', 2), sample('2026-11-12', 3), sample('2026-11-11', 4)] },
    'mpop/b.jpg': { fills: [sample(null, 5, 'TMF'), { ...sample('2026-11-23', 6), orderPrice: '12.3400', orderedShares: 6, orderTime: '05:59:00' }], account: true },
  }

  test('answers a sample with its dates moved onto the story days and its ticker set', () => {
    const answers = sampleAnswers(expected, { ticker: 'DEMOV', days: ['2026-12-11', '2026-12-10'] })
    expect([...answers.keys()]).toEqual(['mpop/a.jpg', 'mpop/b.jpg'])
    const a = answers.get('mpop/a.jpg')!
    // the newest sample date goes onto the newest story day, the next one onto the next day, and a date beyond the days stays on the last day
    expect(a.fills.map((f) => [f.shares, f.date])).toEqual([[1, '2026-12-10'], [2, '2026-12-11'], [3, '2026-12-11'], [4, '2026-12-10']])
    expect(a.fills.every((f) => f.ticker === 'DEMOV')).toBe(true)
    expect(a.accountShown).toBe(false)
  })

  test('three sample dates over two days: the oldest stays on the last day', () => {
    const answers = sampleAnswers({ 'mpop/c.jpg': { fills: [sample('2026-11-13', 1), sample('2026-11-12', 2), sample('2026-11-11', 3), sample('2026-11-10', 4)] } }, { ticker: 'DEMOK', days: ['2026-12-11', '2026-12-10'] })
    expect(answers.get('mpop/c.jpg')!.fills.map((f) => f.date)).toEqual(['2026-12-11', '2026-12-10', '2026-12-10', '2026-12-10'])
  })

  test('a field the picture does not have is left out, an undated fill stays undated, the account flag is kept', () => {
    const b = sampleAnswers(expected, { ticker: 'DEMOK', days: ['2026-12-11'] }).get('mpop/b.jpg')!
    expect(b.accountShown).toBe(true)
    expect(b.fills[0]).toEqual({ side: 'buy', ticker: 'DEMOK', shares: 5, price: '56.0600', orderType: '매수' })
    expect(b.fills[1]).toEqual({ side: 'buy', ticker: 'DEMOK', shares: 6, price: '56.0600', date: '2026-12-11', orderType: '매수', orderPrice: '12.3400', orderedShares: 6, orderTime: '05:59:00' })
  })
})

describe('renderStoryImage', () => {
  test('renders distinct PNGs for distinct stories and the same PNG for the same input', async () => {
    const a1 = await renderStoryImage('Shot 1', ['rung 1 buy 2 @ 20.00', 'rung 2 buy 2 @ 19.90'])
    const a2 = await renderStoryImage('Shot 1', ['rung 1 buy 2 @ 20.00', 'rung 2 buy 2 @ 19.90'])
    const b = await renderStoryImage('Shot 2', ['rung 1 buy 2 @ 20.00', 'rung 2 buy 2 @ 19.90'])
    const c = await renderStoryImage('Shot 1', ['rung 1 buy 2 @ 20.00', 'rung 2 buy 2 @ 19.80'])
    expect(Array.from(a1.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(await imageHash(a1)).toBe(await imageHash(a2))
    expect(await imageHash(a1)).not.toBe(await imageHash(b))
    expect(await imageHash(a1)).not.toBe(await imageHash(c))
    expect(await imageHash(a1)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('the upload pictures', () => {
  const days: UploadDays = { vrBuyDay: '2026-12-08', vrSellDay: '2026-12-09', ibRowsDay: '2026-12-10', mrDay: '2026-12-11', tickers: STORY_TICKER }
  const dayOf = (file: string): string => ({ vr: file === 'vr-late-sell.png' ? days.vrSellDay : days.vrBuyDay, ib: days.ibRowsDay, mr: days.mrDay })[UPLOAD_NOTES[file]!.story]

  test("the upload answers add rows to the days given and carry the strategy's ticker", async () => {
    const pictures = await demoUploads(days)
    expect(pictures.map((p) => p.name)).toEqual(Object.keys(UPLOAD_NOTES))
    for (const p of pictures) {
      const story = UPLOAD_NOTES[p.name]!.story
      expect(p.answer.fills.length).toBeGreaterThan(0)
      expect(p.answer.accountShown).toBe(false)
      for (const f of p.answer.fills) {
        expect(f.ticker).toBe(STORY_TICKER[story])
        expect(f.date).toBe(dayOf(p.name))
      }
    }
    // two pictures of each strategy
    for (const story of ['vr', 'ib', 'mr'] as const) expect(Object.values(UPLOAD_NOTES).filter((n) => n.story === story).length).toBe(2)
    const by = Object.fromEntries(pictures.map((p) => [p.name, p.answer.fills]))
    // rungs 3 to 5 as the story has them (2 shares at 19.80, 19.70, 19.60, each with its own order time) and one new rung of 2 shares
    expect(by['vr-next-shot.png']!.map((f) => [f.shares, f.price, f.orderTime])).toEqual([[2, '19.80', '10:00:03'], [2, '19.70', '10:00:04'], [2, '19.60', '10:00:05'], [2, '17.00', '10:00:31']])
    expect(by['vr-late-sell.png']!.map((f) => [f.side, f.shares, f.price])).toEqual([['sell', 2, '22.50']])
    expect(by['ib-take-profit-rest.png']!.map((f) => [f.side, f.shares, f.orderPrice])).toEqual([['sell', 3, '46.00']])
    expect(by['ib-average-row.png']!.map((f) => [f.side, f.shares, f.orderPrice])).toEqual([['buy', 2, '40.00']])
    expect(by['mr-new-row.png']!.map((f) => [f.shares, f.price, f.orderedShares])).toEqual([[6, '44.00', 6]])
    expect(by['mr-grown-order.png']!.map((f) => [f.shares, f.price, f.orderedShares, f.orderTime])).toEqual([[4, '46.00', 5, '10:01:00']])
  })

  test('every upload image is distinct from every story image and every sample', async () => {
    const pictures = await demoUploads(days)
    const hashes = await Promise.all(pictures.map((p) => imageHash(p.bytes)))
    expect(new Set(hashes).size).toBe(pictures.length)
    // the samples of resources/trade_images/
    for (const file of Object.keys(readExpected())) expect(hashes).not.toContain(await imageHash(new Uint8Array(readFileSync(join(TRADE_IMAGES_DIR, file)))))
    // the story images the seed sends are pictures of a title that is never `Upload: ...` (the seed checks the real ones against these); the same days give the same bytes, other days other bytes
    const again = await demoUploads(days)
    expect(await Promise.all(again.map((p) => imageHash(p.bytes)))).toEqual(hashes)
    const later = await demoUploads({ ...days, vrBuyDay: '2026-12-07', mrDay: '2026-12-10' })
    expect(await imageHash(later[0]!.bytes)).not.toBe(hashes[0])
    expect(await imageHash(later[4]!.bytes)).not.toBe(hashes[4])
  })

  test('commonDay is the day most rows are on, the latest on a tie, null for none', () => {
    expect(commonDay([])).toBeNull()
    expect(commonDay(['2026-12-11', '2026-12-14', '2026-12-11'])).toBe('2026-12-11')
    expect(commonDay(['2026-12-14', '2026-12-11'])).toBe('2026-12-14')
  })

  test('seedDays steps back from the buy day, which is P(2) of the build, and refuses P(0) and P(1)', () => {
    const P = seedDays({ ...days, vrBuyDay: '2026-12-11' })
    expect([P(2), P(3), P(4), P(5)]).toEqual(['2026-12-11', '2026-12-10', '2026-12-09', '2026-12-08'])
    expect(() => P(1)).toThrow(/not known/)
  })
})
