import { describe, expect, test } from 'bun:test'
import { parseUsd } from '@st/core'
import type { NewCorrection } from '../src/domain/mr/correction-types'
import { fakeCorrectionRepo } from './mr-fake-corrections'

// The real repo is proven in db-mr-corrections.test.ts. The concurrent-apply test in mr-corrections.test.ts depends on
// the fake handing out copies, as the real repo does.
const input: NewCorrection = {
  runId: 1, fillId: 1001, captureId: 2001, side: 'sell', ticker: 'CR',
  bookedShares: 270, bookedFilledOn: '2026-11-12', bookedPrice: parseUsd('64.70'), bookedFee: 345,
  proposedPrice: parseUsd('64.07'), proposedFee: 340,
}

describe('fakeCorrectionRepo', () => {
  test('a fetched row is not changed by a later decide', async () => {
    const { repo } = fakeCorrectionRepo()
    const id = await repo.insert(input)
    const before = await repo.get(id)
    const listed = await repo.listOpen()
    const blocking = await repo.listBlocking(1001, parseUsd('64.07'))
    expect(await repo.decide(id, 'applied')).toBe(true)
    expect(before!.status).toBe('open')
    expect(listed[0]!.status).toBe('open')
    expect(blocking[0]!.status).toBe('open')
    expect((await repo.get(id))!.status).toBe('applied')
  })
})
