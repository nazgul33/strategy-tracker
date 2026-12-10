import { spyOn } from 'bun:test'
import { SPLIT_CALENDAR_REFUSAL, readRefusal, type RefusalState } from '../src/domain/split-calendar-refusal'
import { listed, setup } from './split-calendar-fixture'

export type Sent = { text: string; extra?: Record<string, unknown> }

/** The calendar job fixture with every send recorded together with its extra (the keyboard). */
export async function setupRefusal(o: Parameters<typeof setup>[0] = {}) {
  const t = await setup(o)
  const sends: Sent[] = []
  t.deps.send = async (_chat, text, extra) => { sends.push({ text, ...(extra === undefined ? {} : { extra }) }) }
  const state = (): RefusalState | null => readRefusal(t.f.settings)
  const stored = (): string | undefined => t.f.settings[SPLIT_CALENDAR_REFUSAL]
  /** `stored` rows T0.. dated `dated`, of which the next answer lists the first `listedCount` (and one far row). */
  const store = (stored: number, listedCount: number, dated = '2026-12-20') => {
    const tickers = Array.from({ length: stored }, (_, i) => `T${i}`)
    t.cal.seed(tickers.map((ticker) => ({ ticker, effectiveOn: dated as never })))
    t.script.answer = [...tickers.slice(0, listedCount).map((x) => listed(x, dated)), listed('ZZZ', '2027-03-01')]
    return tickers
  }
  /** Runs `job` with console.error silenced; answers the lines it logged. */
  const quiet = async <T>(job: () => Promise<T>): Promise<{ out: T; lines: string[] }> => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const out = await job()
      return { out, lines: error.mock.calls.map((c) => c.join(' ')) }
    } finally {
      error.mockRestore()
    }
  }
  return { ...t, sends, state, stored, store, quiet }
}

export const questions = (sends: Sent[]) => sends.filter((s) => s.text.startsWith('⚠️ Split calendar'))
