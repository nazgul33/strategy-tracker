import { describe, expect, test } from 'bun:test'
import { openHeld } from './ib-held-fixture'
import { makeCapture } from './wire-capture-fakes'
import { MORNING, seedIb } from './wire-ib-status-fixture'

describe('IB blocks in /status: paused, held and closed runs', () => {
  test('a held run is listed with ib-status-held; a closed run is not listed', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const held = await seedIb(h, 'H', 'TQQQ')
    const closed = await seedIb(h, 'C', 'SOXL')
    await openHeld(h.repos, held, '2026-12-08')
    await h.repos.ibRunRepo.updateStatus(closed, 'closed', null)
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe(`IB run #${held} TQQQ\nPaused for a possible split: answer it on the run page.\nShares: 10  Cash: $1900.00\nNo orders were logged today.`)
  })
})
