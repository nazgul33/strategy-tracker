import { describe } from 'bun:test'
import { makeSplitCalendarFake } from './split-calendar-fakes'
import { splitCalendarCases } from './split-calendar-cases'

describe('the split calendar fake behaves as the real repository does', () => {
  const f = makeSplitCalendarFake()
  let seq = 0

  splitCalendarCases(() => ({
    repo: f.splitCalendarRepo,
    ticker: () => `SC${seq++}`,
    age: async (id) => {
      const row = f.rows.find((r) => r.id === id)!
      row.firstSeenAt -= 3_600_000
      row.lastSeenAt -= 3_600_000
    },
  }))
})
