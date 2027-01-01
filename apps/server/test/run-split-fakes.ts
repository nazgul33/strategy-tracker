import { DomainError } from '@st/core'
import type { RunState } from '@st/core'
import type { NewLedgerEntry, NewRunSplitAnswer, RunSplitAnswerRow, RunSplitRepo } from '../src/domain/repo-types'

const byDay = (a: RunSplitAnswerRow, b: RunSplitAnswerRow) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : a.id - b.id)
const isoOf = (ms: number): string => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

/**
 * The `run` hooks of `makeRunSplitFake` over a fixture's own state and ledger fakes, all or nothing and in the real repository's order
 * (the ledger row, then the state): a failing state save takes the ledger row back out of `ledgerRows`, the fixture's ledger table.
 * The repos are called through their objects, so a test that patches one of their methods is seen.
 */
export function runWriteOver(bucketRepo: { saveState(runId: number, state: RunState): Promise<void> }, ledgerRepo: { insert(l: NewLedgerEntry): Promise<void> }, ledgerRows: unknown[]) {
  return {
    async write(runId: number, state: RunState, entry: NewLedgerEntry | null) {
      const mark = ledgerRows.length
      if (entry !== null) await ledgerRepo.insert(entry)
      try {
        await bucketRepo.saveState(runId, state)
      } catch (e) {
        ledgerRows.length = mark
        throw e
      }
    },
  }
}

/**
 * In-memory runSplitRepo that behaves as the real one: an answer is unique by run and day (a second one throws
 * `DomainError('split-answered')`), `listForRun` is ascending by day then id, and `markAsked` is idempotent. `answers` is the table
 * itself and `asks` holds `<runId>|<day>` keys, so a test may write to them. Answers are stamped by `now`: a fixed instant, never the real
 * clock, on or after every fixture's today and the other fakes' `FAKE_CREATED_AT`.
 */
export function makeRunSplitFake(now: () => number = () => Date.UTC(2026, 11, 10, 15), run?: { write(runId: number, state: RunState, entry: NewLedgerEntry | null): Promise<void> }) {
  const answers: RunSplitAnswerRow[] = []
  const asks = new Set<string>()
  let nextId = 1

  const insert = async (a: NewRunSplitAnswer): Promise<number> => {
    if (answers.some((r) => r.runId === a.runId && r.effectiveOn === a.effectiveOn)) {
      throw new DomainError('split-answered', `run ${a.runId} already answered the split of ${a.effectiveOn}`)
    }
    const at = now()
    const id = nextId++
    answers.push({ ...a, id, createdAt: isoOf(at), createdAtMs: at })
    return id
  }

  const runSplitRepo = {
    async listForRun(runId) {
      return answers.filter((r) => r.runId === runId).sort(byDay).map((r) => ({ ...r }))
    },
    insert,
    // all or nothing, as the real one: `run.write` saves the state and the ledger row (the fixture that has them) and may throw
    async insertWithState(a: NewRunSplitAnswer, state: RunState, ledger: (answerId: number) => NewLedgerEntry | null) {
      if (run === undefined) throw new Error('makeRunSplitFake needs the `run` hooks for insertWithState')
      const id = await insert(a)
      try {
        await run.write(a.runId, state, ledger(id))
      } catch (e) {
        answers.splice(answers.findIndex((r) => r.id === id), 1)
        throw e
      }
      return id
    },
    async remove(runId, id) {
      const i = answers.findIndex((r) => r.runId === runId && r.id === id)
      if (i < 0) return false
      answers.splice(i, 1)
      return true
    },
    async asked(runId, effectiveOn) { return asks.has(`${runId}|${effectiveOn}`) },
    async markAsked(runId, effectiveOn) { asks.add(`${runId}|${effectiveOn}`) },
  } satisfies RunSplitRepo

  return { answers, asks, runSplitRepo }
}
