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

describe('fake captureChoiceRepo accepts the answer ib', () => {
  test('answer ib claims the row once', async () => {
    const c = makeChoiceFakes()
    const id = await c.captureChoiceRepo.park({ chatId: 'c', messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-11-30' })
    expect(await c.captureChoiceRepo.answer(id, 'ib', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    expect((await c.captureChoiceRepo.get(id))!.answer).toBe('ib')
    expect(await c.captureChoiceRepo.answer(id, 'mr', new Date('2000-01-01T00:00:00Z'))).toBe(false)
  })
})
