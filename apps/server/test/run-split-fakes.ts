import { DomainError } from '@st/core'
import type { NewRunSplitAnswer, RunSplitAnswerRow, RunSplitRepo } from '../src/domain/repo-types'

const byDay = (a: RunSplitAnswerRow, b: RunSplitAnswerRow) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : a.id - b.id)
const isoOf = (ms: number): string => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

/**
 * In-memory runSplitRepo that behaves as the real one: an answer is unique by run and day (a second one throws
 * `DomainError('split-answered')`), `listForRun` is ascending by day then id, and `markAsked` is idempotent. `answers` is the table
 * itself and `asks` holds `<runId>|<day>` keys, so a test may write to them.
 */
export function makeRunSplitFake(now: () => number = Date.now) {
  const answers: RunSplitAnswerRow[] = []
  const asks = new Set<string>()
  let nextId = 1

  const runSplitRepo = {
    async listForRun(runId) {
      return answers.filter((r) => r.runId === runId).sort(byDay).map((r) => ({ ...r }))
    },
    async insert(a: NewRunSplitAnswer) {
      if (answers.some((r) => r.runId === a.runId && r.effectiveOn === a.effectiveOn)) {
        throw new DomainError('split-answered', `run ${a.runId} already answered the split of ${a.effectiveOn}`)
      }
      const at = now()
      const id = nextId++
      answers.push({ ...a, id, createdAt: isoOf(at), createdAtMs: at })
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
