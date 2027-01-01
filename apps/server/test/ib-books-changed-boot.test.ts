import { describe, expect, spyOn, test } from 'bun:test'
import { noticeBooksChanged } from '../src/wire/ib-after-write'
import { clearUntoldBooksMarks } from '../src/wire/ib-books-notices'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { fixedDay } from './ib-plan-fixture'

const AT = new Date(`${IB_TODAY}T15:00:00Z`) // 10:00 New York

async function moved() {
  const day = await fixedDay()
  await ibFill(day.f, day.runId, 'buy', 5, 90_000n, IB_PREV)
  const marked = () => day.f.repos.ibDayNoticeRepo.has(day.runId, IB_TODAY, 'books-changed')
  const claim = () => day.f.repos.ibDayNoticeRepo.put(day.runId, IB_TODAY, 'books-changed')
  return { ...day, marked, claim }
}

describe('clearUntoldBooksMarks', () => {
  test('a mark with no changed row is removed, and the next trigger tells', async () => {
    const { f, run, after, marked, claim } = await moved()
    await claim()
    expect(await noticeBooksChanged(run, after)).toBe(false) // the claim a crash left
    await clearUntoldBooksMarks(f.repos, AT)
    expect(await marked()).toBe(false)
    expect(await noticeBooksChanged(run, after)).toBe(true)
  })

  test('a mark with its changed row stays, and nothing is told again', async () => {
    const { f, run, after, marked, sent } = await moved()
    expect(await noticeBooksChanged(run, after)).toBe(true)
    await clearUntoldBooksMarks(f.repos, AT)
    expect(await marked()).toBe(true)
    expect(await noticeBooksChanged(run, after)).toBe(false)
    expect(sent).toHaveLength(2)
  })

  test('a paused run is cleared too, a closed run and a mark of another day are left', async () => {
    for (const [status, left] of [['paused', false], ['closed', true]] as const) {
      const { f, runId, marked, claim } = await moved()
      await claim()
      await f.repos.ibDayNoticeRepo.put(runId, IB_PREV, 'books-changed')
      await f.repos.ibRunRepo.updateStatus(runId, status, null)
      await clearUntoldBooksMarks(f.repos, AT)
      expect(await marked()).toBe(left)
      expect(await f.repos.ibDayNoticeRepo.has(runId, IB_PREV, 'books-changed')).toBe(true)
    }
  })

  test('a failure is logged and never thrown', async () => {
    const { f, runId, claim } = await moved()
    await claim()
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      f.repos.ibDayNoticeRepo.remove = async () => { throw new Error('database down') }
      await clearUntoldBooksMarks(f.repos, AT)
      f.repos.ibRunRepo.list = async () => { throw new Error('list down') }
      await clearUntoldBooksMarks(f.repos, AT)
      expect(errors.mock.calls).toEqual([
        ['[ib-orders-changed] start-up check of the mark failed:', { runId }, 'Error: database down'],
        ['[ib-orders-changed] start-up mark check failed:', 'Error: list down'],
      ])
    } finally {
      errors.mockRestore()
    }
  })
})
