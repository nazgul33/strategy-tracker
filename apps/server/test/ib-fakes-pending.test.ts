import { describe, test, expect } from 'bun:test'
import { makeChoiceFakes } from './capture-choice-fakes'
import { makeIbFakes } from './ib-fakes'
import { ibPendingRepoCases } from './ib-pending-repo-cases'

ibPendingRepoCases('fake ibPendingRepo behaves like the real one', async () => {
  const f = makeIbFakes()
  let runs = 6
  let captures = 0
  return { repos: f.repos, run: async () => ++runs, capture: async () => ++captures }
})

describe('fake ibPendingRepo: what the fakes hand out', () => {
  test('the fake store lists the pending rows next to the fills', async () => {
    const f = makeIbFakes()
    await f.repos.ibPendingRepo.insertMany([{ runId: 7, captureId: 1, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null }])
    expect(f.pending).toHaveLength(1)
  })
})

describe('fake captureChoiceRepo accepts the answer ib', () => {
  test('answer ib claims the row once', async () => {
    const c = makeChoiceFakes()
    const id = await c.captureChoiceRepo.park({ chatId: 'c', messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-11-30' })
    expect(await c.captureChoiceRepo.answer(id, 'ib', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    expect((await c.captureChoiceRepo.get(id))!.answer).toBe('ib')
    expect(await c.captureChoiceRepo.answer(id, 'mr', new Date('2000-01-01T00:00:00Z'))).toBe(false)
  })
})
