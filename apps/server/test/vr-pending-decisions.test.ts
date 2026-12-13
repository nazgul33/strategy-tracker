import { describe, test, expect } from 'bun:test'
import { confirmAllVrPending, confirmVrPending, editVrPending, listVrPending, previewVrConfirmAll, rejectVrPending, restoreVrPending } from '../src/domain/vr/pending'
import { fill, ID, idf, img, setup } from './vr-reads-fixture'

type S = Awaited<ReturnType<typeof setup>>
const rowsOf = (s: S) => s.repos.vrPendingRepo.listForRun(s.runId, 'pending')
const keptOf = (s: S) => s.images.map((i) => [i.captureId, i.keep])
const confirmAll = async (s: S) => {
  const p = await previewVrConfirmAll(s.run, s.deps)
  return confirmAllVrPending(s.run, s.deps, { rowIds: p.book.map((r) => r.id), replaceFillIds: p.replace.map((f) => f.id) })
}
const EDIT = { side: 'buy', shares: 4, price: '45.15', fee: '0.32', filledOn: '2026-11-09' }

describe('a VR confirm writes the decision of its read', () => {
  test('a confirm as it stands is a confirmed decision with the read\'s values and no override', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '45.15', fee: '0.32', orderPrice: '45.15' })])
    const [row] = await rowsOf(s)
    await confirmVrPending(s.run, row!.id, s.deps)
    expect(s.h.records.decisions).toMatchObject([{
      readId: s.reads[0]!.id, captureId: row!.captureId, runId: s.runId, outcome: 'confirmed', feeOverridden: false,
      final: { side: 'buy', shares: 3, price: 451_500n, filledOn: '2026-11-09', fee: 32, orderPrice: 451_500n },
    }])
    expect(s.images).toEqual([])
  })

  test('an edited confirm that asks to keep raises the keep flag and the decision holds the edited values', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '45.15', fee: '0.32' })])
    const [row] = await rowsOf(s)
    await editVrPending(s.run, row!.id, EDIT, s.deps)
    await confirmVrPending(s.run, row!.id, s.deps, undefined, true)
    expect(s.h.records.decisions).toMatchObject([{ outcome: 'confirmed', final: { shares: 4, price: 451_500n, fee: 32 }, feeOverridden: false }])
    expect(keptOf(s)).toEqual([[row!.captureId, true]])
  })

  test('a typed fee where none was read is an override', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    const [row] = await rowsOf(s)
    await editVrPending(s.run, row!.id, { ...EDIT, shares: 3, price: '44.39' }, s.deps)
    await confirmVrPending(s.run, row!.id, s.deps)
    expect(s.h.records.decisions).toMatchObject([{ final: { fee: 32 }, feeOverridden: true }])
  })

  test('an order price edited on the row is the decision\'s order price; an unedited one stays the read\'s', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ orderPrice: '44.39' }), fill({ side: 'sell', price: '61.10', orderPrice: '61.10' })])
    const [a, b] = await rowsOf(s)
    await editVrPending(s.run, a!.id, { side: 'buy', shares: 3, price: '44.39', filledOn: '2026-11-09', orderPrice: '44.00' }, s.deps)
    await confirmVrPending(s.run, a!.id, s.deps)
    await confirmVrPending(s.run, b!.id, s.deps)
    expect(s.h.records.decisions.map((d) => d.final?.orderPrice)).toEqual([440_000n, 611_000n])
  })

  test('a confirm that does not ask to keep drops the image but never the decision', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    const [row] = await rowsOf(s)
    await editVrPending(s.run, row!.id, { ...EDIT, shares: 3, price: '44.39' }, s.deps)
    await confirmVrPending(s.run, row!.id, s.deps)
    expect(s.images).toEqual([])
    expect(s.h.records.decisions).toHaveLength(1)
  })

  test('a confirm whose decision cannot be written books nothing and keeps the row waiting', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    const [row] = await rowsOf(s)
    s.h.records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    await expect(confirmVrPending(s.run, row!.id, s.deps, undefined, true)).rejects.toThrow('decision-down')
    expect(s.h.vr.fills).toEqual([])
    expect((await rowsOf(s)).map((r) => r.id)).toEqual([row!.id])
    expect(keptOf(s)).toEqual([[row!.captureId, false]])
  })

  test('a row updating a booked fill records its decision in the same replace', async () => {
    const s = await setup()
    await s.book('buy', 2, 443_000n, '2026-11-09', { source: 'capture', orderPrice: 443_900n, ...ID })
    await s.take(img(1), [idf()])
    const [row] = await rowsOf(s)
    await confirmVrPending(s.run, row!.id, s.deps, undefined, true)
    expect(s.h.records.decisions).toMatchObject([{ outcome: 'confirmed', final: { shares: 3, price: 443_900n } }])
    expect(keptOf(s)).toEqual([[row!.captureId, true]])
  })

  test('a row with no read (from before reads were recorded) is decided and its image kept, with no record', async () => {
    const s = await setup()
    const [pid] = await s.repos.vrPendingRepo.insertMany([{ runId: s.runId, captureId: 7, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null }])
    await s.repos.captureImageRepo.insertIgnore({ captureId: 7, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 })
    await rejectVrPending(s.run, pid!, s.deps, true)
    expect(s.h.records.decisions).toEqual([])
    expect(keptOf(s)).toEqual([[7, true]])
  })
})

describe('a VR reject writes the decision of its read', () => {
  test('a reject with keepImage raises keep and records a rejected decision with no final', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    const [row] = await rowsOf(s)
    await rejectVrPending(s.run, row!.id, s.deps, true)
    expect(s.h.records.decisions).toMatchObject([{ outcome: 'rejected', final: null, feeOverridden: false, captureId: row!.captureId }])
    expect(keptOf(s)).toEqual([[row!.captureId, true]])
  })

  test('a reject without keepImage drops the image and keeps the decision', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    const [row] = await rowsOf(s)
    await rejectVrPending(s.run, row!.id, s.deps)
    expect(s.images).toEqual([])
    expect(s.h.records.decisions).toMatchObject([{ outcome: 'rejected' }])
  })

  test('a reject keeps the image while another row of its capture waits', async () => {
    const s = await setup()
    await s.take(img(1), [fill(), fill({ price: '44.50' })])
    const [a] = await rowsOf(s)
    await rejectVrPending(s.run, a!.id, s.deps)
    expect(s.images).toHaveLength(1)
  })
})

describe('Confirm all', () => {
  test('writes every row\'s decision in its transaction and never keeps the image', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '45.15', fee: '0.32' }), fill({ shares: 5, price: '44.00' })])
    const [a] = await rowsOf(s)
    await editVrPending(s.run, a!.id, { ...EDIT, price: '45.20' }, s.deps)
    expect(await confirmAll(s)).toMatchObject({ confirmed: 2 })
    expect(s.h.records.decisions.map((d) => [d.outcome, d.final?.price]).sort()).toEqual([['confirmed', 440_000n], ['confirmed', 452_000n]])
    expect(s.images).toEqual([])
  })

  test('a Confirm all refused writes no decision', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    const p = await previewVrConfirmAll(s.run, s.deps)
    await expect(confirmAllVrPending(s.run, s.deps, { rowIds: [...p.book.map((r) => r.id), 999], replaceFillIds: [] })).rejects.toThrow()
    expect(s.h.records.decisions).toEqual([])
  })
})

describe('a restored row decided again', () => {
  test('has two decisions and the latest wins', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '45.15', fee: '0.32' })])
    const [row] = await rowsOf(s)
    await rejectVrPending(s.run, row!.id, s.deps, true)
    await restoreVrPending(s.run, row!.id, s.deps)
    await confirmVrPending(s.run, row!.id, s.deps)
    const readId = s.reads[0]!.id
    expect(s.h.records.decisions.filter((d) => d.readId === readId).map((d) => d.outcome)).toEqual(['rejected', 'confirmed'])
    expect((await s.h.records.visionDecisionRepo.latestForReads([readId])).get(readId)).toMatchObject({ outcome: 'confirmed', final: { shares: 3 } })
  })
})

describe('the waiting list', () => {
  test('carries imageKept and edited: edited against the read, imageKept from the image', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ price: '45.15', fee: '0.32' }), fill({ shares: 5, price: '44.00', fee: '0.30' })])
    const [a, b] = await rowsOf(s)
    expect((await listVrPending(s.run, s.deps)).map((r) => [r.hasImage, r.imageKept, r.edited])).toEqual([[true, false, false], [true, false, false]])
    await editVrPending(s.run, a!.id, EDIT, s.deps)
    await confirmVrPending(s.run, a!.id, s.deps, undefined, true)
    const left = await listVrPending(s.run, s.deps)
    expect(left.map((r) => [r.id, r.hasImage, r.imageKept, r.edited])).toEqual([[b!.id, true, true, false]])
  })

  test('a date typed over an undated read, or a fee cleared where none was read, is not an edit; a changed side is', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ date: undefined })])
    const [row] = await rowsOf(s)
    await editVrPending(s.run, row!.id, { side: 'buy', shares: 3, price: '44.39', filledOn: '2026-11-05' }, s.deps)
    expect((await listVrPending(s.run, s.deps))[0]!.edited).toBe(false)
    await editVrPending(s.run, row!.id, { side: 'sell', shares: 3, price: '44.39', filledOn: '2026-11-05' }, s.deps)
    expect((await listVrPending(s.run, s.deps))[0]!.edited).toBe(true)
  })

  test('a row with no read is never edited', async () => {
    const s = await setup()
    await s.repos.vrPendingRepo.insertMany([{ runId: s.runId, captureId: 7, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null }])
    expect((await listVrPending(s.run, s.deps))[0]).toMatchObject({ edited: false, imageKept: false })
  })
})
