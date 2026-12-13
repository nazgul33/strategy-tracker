import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import type { NewPending } from '../src/domain/repo-types'
import type { NewCaptureRead } from '../src/domain/vision-records-types'
import { createApp } from '../src/http/app'
import { makeCaptureHandlers } from '../src/wire/capture'
import { makeInlineLane } from '../src/wire/capture-lane'
import { t } from '@st/telegram/i18n'
import { makeFakes, makeDeps, json, loginAs, createRun } from './http-fakes'
import { makeVrFakes } from './vr-fakes'
import { makeIbFakes } from './ib-fakes'
import { makeChoiceFakes } from './capture-choice-fakes'
import { makePriceSplitFake } from './day-fakes'
import { TODAY, decisionsOf, setup } from './mr-decisions-fixture'
import { staticVision } from './wire-capture-fakes'

describe('Telegram reject', () => {
  async function telegram() {
    const s = await setup(2)
    const sent: string[] = []
    const repos = { ...s.f.repos, captureChoiceRepo: makeChoiceFakes().captureChoiceRepo, ...makeVrFakes({ otherRuns: () => [...s.f._stores.runs.values()] }).repos, ...makeIbFakes().repos, ...s.records, priceSplitRepo: makePriceSplitFake([]).priceSplitRepo, priceHistoryRepo: { listForTicker: async () => [] }, pendingRepo: { ...s.f.repos.pendingRepo, get: async (id: number) => s.f._stores.pending.find((p: any) => p.id === id) ?? null } }
    const handlers = makeCaptureHandlers({ maskScreenshots: false,
      lane: makeInlineLane(),
      repos, getVision: staticVision({ baseUrl: 'http://x', model: 'm', apiKey: 'k' }),
      today: () => TODAY, allowedChatIds: [], send: async (_chat, text) => { sent.push(text) },
    })
    return { ...s, sent, handlers }
  }

  test('rejecting writes a rejected decision; the last reject of the capture drops its image and the decisions stay', async () => {
    const { f, records, ids, sent, handlers } = await telegram()
    await handlers.onConfirm('777', `no:${ids[0]}`, false)
    expect(f._stores.captureImages).toHaveLength(1)
    expect(decisionsOf(records)).toMatchObject([{ readId: records.reads[0]!.id, outcome: 'rejected', final: null }])

    await handlers.onConfirm('777', `no:${ids[1]}`, false)
    expect(f._stores.captureImages).toHaveLength(0)
    expect(decisionsOf(records)).toHaveLength(2)
    expect(sent).toEqual([t('rejected-line', 'en'), t('rejected-line', 'en')])
  })

  test('a repeat reject says already handled and writes nothing more', async () => {
    const { records, ids, sent, handlers } = await telegram()
    await handlers.onConfirm('777', `no:${ids[0]}`, false)
    await handlers.onConfirm('777', `no:${ids[0]}`, false)
    expect(sent).toEqual([t('rejected-line', 'en'), t('confirm-err-already-handled', 'en')])
    expect(decisionsOf(records)).toHaveLength(1)
  })
})

describe('the pending routes', () => {
  async function routes() {
    const fakes = makeFakes()
    const app = createApp(makeDeps(fakes))
    const auth = await loginAs(app)
    const runId = await createRun(app, auth, { strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'rj', poolCents: 1_000_000, costPpm: 100 })
    const base: NewPending = { runId, captureId: 5, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 1, price: parseUsd('10.00'), fee: null, filledOn: '2026-11-10', status: 'pending', detectedSide: 'buy', detectedShares: 1, detectedPrice: parseUsd('10.00'), detectedFilledOn: null, detectedFee: null, detectedAt: '2026-11-10 09:00:00' }
    const rows = [await fakes.repos.pendingRepo.insert({ ...base }), await fakes.repos.pendingRepo.insert({ ...base })] as [number, number]
    const read = (pendingId: number, position: number): NewCaptureRead => ({
      visionCallId: 1, captureId: 5, position, side: 'buy', ticker: 'AAPL', shares: 1, price: parseUsd('10.00'), fee: null, filledOn: null, orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: 'mr', pendingId, correctionId: null, cites: null, setAsideUntil: null,
    })
    await fakes.records.captureReadRepo.insertMany([read(rows[0], 0), read(rows[1], 1)])
    await fakes.repos.captureImageRepo.insertIgnore({ captureId: 5, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 })
    const post = (path: string, body?: unknown) => app.request(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers: { ...json, ...auth } })
    return { fakes, rows, post }
  }

  test('rejecting the last unkept fill drops the image; a rejected fill with a waiting sibling keeps it; both decisions stay', async () => {
    const { fakes, rows, post } = await routes()
    const res = await post(`/api/pending/${rows[0]}/reject`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(fakes.captureImages).toHaveLength(1)
    expect(fakes.records.decisions).toMatchObject([{ outcome: 'rejected', final: null }])

    expect((await post(`/api/pending/${rows[1]}/reject`)).status).toBe(200)
    expect(fakes.captureImages).toHaveLength(0)
    expect(fakes.records.decisions).toHaveLength(2)
  })

  test('a confirm answers ok with no archive flag', async () => {
    const { fakes, rows, post } = await routes()
    const res = await post(`/api/pending/${rows[0]}/confirm`, { keepImage: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(fakes.captureImages[0]).toMatchObject({ keep: true })
    expect(fakes.records.decisions).toMatchObject([{ outcome: 'confirmed', final: { shares: 1 } }])
  })

  test('a decision that cannot be written answers an error, leaves the row waiting and books nothing', async () => {
    const { fakes, rows, post } = await routes()
    fakes.records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    const res = await post(`/api/pending/${rows[0]}/confirm`, { keepImage: true })
    expect(res.status).toBe(422)
    expect(fakes.fills).toHaveLength(0)
    expect(fakes.pending.find((p) => p.id === rows[0])!.status).toBe('pending')
    expect(fakes.captureImages[0]).toMatchObject({ keep: false })
  })
})
