import { DomainError } from '@st/core'
import type { RunState } from '@st/core'
import type { AnswerWrites, NewLedgerEntry, NewRunSplitAnswer, RunRestore, RunSplitAnswerRow, RunSplitRepo, SplitEventWrite } from '../src/domain/repo-types'
import { checkSplitEvent, type SplitEventFake } from './split-pause-fakes'

const byDay = (a: RunSplitAnswerRow, b: RunSplitAnswerRow) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : a.id - b.id)
const isoOf = (ms: number): string => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

/**
 * The `run` hooks of `makeRunSplitFake` over a fixture's own state and ledger fakes, all or nothing and in the real repository's order
 * (the ledger row, then the state): a failing state save takes the ledger row back out of `ledgerRows`, the fixture's ledger table.
 * The repos are called through their objects, so a test that patches one of their methods is seen.
 */
export function runWriteOver(
  bucketRepo: { loadState(runId: number): Promise<RunState>; saveState(runId: number, state: RunState): Promise<void> },
  ledgerRepo: { insert(l: NewLedgerEntry): Promise<void> }, ledgerRows: unknown[],
) {
  return {
    /** Writes both and answers how to take them back, for a later step of the same transaction that fails. */
    async write(runId: number, state: RunState, entry: NewLedgerEntry | null): Promise<() => Promise<void>> {
      const before = await bucketRepo.loadState(runId)
      const mark = ledgerRows.length
      if (entry !== null) await ledgerRepo.insert(entry)
      try {
        await bucketRepo.saveState(runId, state)
      } catch (e) {
        ledgerRows.length = mark
        throw e
      }
      return async () => {
        ledgerRows.length = mark
        await bucketRepo.saveState(runId, before)
      }
    },
  }
}

/**
 * In-memory runSplitRepo that behaves as the real one: an answer is unique by run and day (a second one throws
 * `DomainError('split-answered')`), `listForRun` is ascending by day then id, and `markAsked` is idempotent. `answers` is the table
 * itself and `asks` holds `<runId>|<day>` keys, so a test may write to them. Answers are stamped by `now`: a fixed instant, never the real
 * clock, on or after every fixture's today and the other fakes' `FAKE_CREATED_AT`. `events` is what an answer that closes or opens a split
 * event writes to.
 */
export function makeRunSplitFake(
  now: () => number = () => Date.UTC(2026, 11, 10, 15), run?: ReturnType<typeof runWriteOver>,
  events?: Pick<SplitEventFake, 'splitEventRepo'>,
) {
  const answers: RunSplitAnswerRow[] = []
  const asks = new Set<string>()
  let nextId = 1

  const eventRepo = () => {
    if (events === undefined) throw new Error('makeRunSplitFake needs the split event fake (`events`) for a write that closes or opens one')
    return events.splitEventRepo
  }
  /** One transaction in the real one: what the event refuses is refused before anything is written. */
  const insert = async (a: NewRunSplitAnswer, and?: AnswerWrites): Promise<number> => {
    if (answers.some((r) => r.runId === a.runId && r.effectiveOn === a.effectiveOn && r.id !== and?.replaces)) {
      throw new DomainError('split-answered', `run ${a.runId} already answered the split of ${a.effectiveOn}`)
    }
    if (and?.closes !== undefined) checkSplitEvent(and.closes)
    const replaced = answers.findIndex((r) => r.runId === a.runId && r.id === and?.replaces)
    if (replaced >= 0) answers.splice(replaced, 1)
    const at = now()
    const id = nextId++
    answers.push({ ...a, id, createdAt: isoOf(at), createdAtMs: at })
    return id
  }
  const closeEvent = async (runId: number, closes: AnswerWrites['closes']) => {
    if (closes !== undefined) await eventRepo().close(runId, closes.effectiveOn, closes)
  }

  const runSplitRepo = {
    async listForRun(runId) {
      return answers.filter((r) => r.runId === runId).sort(byDay).map((r) => ({ ...r }))
    },
    async insert(a: NewRunSplitAnswer, and?: AnswerWrites) {
      const id = await insert(a, and)
      await closeEvent(a.runId, and?.closes)
      return id
    },
    // all or nothing, as the real one: `run.write` saves the state and the ledger row (the fixture that has them) and may throw
    async insertWithState(a: NewRunSplitAnswer, state: RunState, ledger: (answerId: number) => NewLedgerEntry | null, and?: AnswerWrites) {
      if (run === undefined) throw new Error('makeRunSplitFake needs the `run` hooks for insertWithState')
      const before = [...answers]
      const id = await insert(a, and)
      try {
        await run.write(a.runId, state, ledger(id))
      } catch (e) {
        answers.splice(0, answers.length, ...before)
        throw e
      }
      await closeEvent(a.runId, and?.closes)
      return id
    },
    async remove(runId: number, id: number, reopen?: SplitEventWrite, restore?: RunRestore) {
      if (!answers.some((r) => r.runId === runId && r.id === id)) return false
      if (restore !== undefined && run === undefined) throw new Error('makeRunSplitFake needs the `run` hooks to restore a state')
      const undo = restore === undefined ? undefined : await run!.write(runId, restore.state, restore.ledger)
      try {
        if (reopen !== undefined) await eventRepo().open(reopen)
      } catch (e) {
        await undo?.()
        throw e
      }
      answers.splice(answers.findIndex((r) => r.runId === runId && r.id === id), 1)
      return true
    },
    async asked(runId, effectiveOn) { return asks.has(`${runId}|${effectiveOn}`) },
    async markAsked(runId, effectiveOn) { asks.add(`${runId}|${effectiveOn}`) },
  } satisfies RunSplitRepo

  return { answers, asks, runSplitRepo }
}
