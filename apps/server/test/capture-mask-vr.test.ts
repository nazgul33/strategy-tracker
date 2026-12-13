import { describe, expect, test } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { makeCaptureRouting, type CaptureEvent } from '../src/wire/capture-route'
import { makeCaptureFakes, staticVision } from './wire-capture-fakes'
import { ACCOUNT, BAND_ROWS, blackRows, grey, visionWith } from './mask-fixtures'

const FILL = { side: 'buy', ticker: 'TQQQ', shares: 3, price: '44.39', date: '2026-11-09' }

describe('a VR screenshot whose fills were all set aside is stored through the routing core\'s masked image', () => {
  test('the stored bytes are the masked ones, the capture says masked, and the read is a listed set-aside read', async () => {
    const fakes = makeCaptureFakes({ runs: [] })
    const stored: { captureId: number; bytes: Buffer }[] = []
    fakes.repos.captureImageRepo.insertIgnore = async (row) => { stored.push({ captureId: row.captureId, bytes: Buffer.from(row.bytes) }); return true }
    const runId = await fakes.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'vr-mask', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
    await fakes.repos.vrCycleRepo.open({
      runId, seq: 1, scheduledStart: '2026-11-03', startDate: '2026-11-03', vCents: 935_000, bandMinCents: 794_750, bandMaxCents: 1_075_250, openShares: 176, openPoolCents: 100_000,
      buyBudgetCents: 50_000, buyLot: 3, sellLot: 2, prevClose: null, evalCents: null, poolBeforeCents: null, ...DEFAULT_VR_SETTINGS, depositCents: 0, vKept: false, openFillId: 0,
    }, null)
    await fakes.repos.vrFillRepo.insert({ runId, side: 'buy', shares: 3, price: 443_900n, fee: 0, filledOn: '2026-11-09', source: 'manual' })
    const vision = visionWith([FILL], [ACCOUNT])
    const route = makeCaptureRouting({ repos: fakes.repos, getVision: staticVision(), today: () => '2026-11-10', fetchImpl: vision.fetchImpl, maskScreenshots: true })
    const events: CaptureEvent[] = []
    const original = await grey('png')
    await route({ image: original, pinnedRunId: runId, source: 'web' }, async (e) => { events.push(e) })
    expect(events).toMatchObject([{ type: 'vr-outcome', outcome: { waiting: 0, dropped: 1, setAside: 1 } }])
    expect(fakes.vr.pending).toEqual([])
    expect(stored).toHaveLength(1)
    expect(stored[0]!.bytes.toString('base64')).not.toBe(original.base64)
    expect(await blackRows(stored[0]!.bytes.toString('base64'))).toEqual(BAND_ROWS)
    expect(fakes.captures.map((c) => c.masked)).toEqual([true])
    expect(fakes.records.reads.filter((r) => r.disposition === 'set-aside')).toMatchObject([{ captureId: stored[0]!.captureId, setAsideUntil: '2026-11-16' }])
  })
})
