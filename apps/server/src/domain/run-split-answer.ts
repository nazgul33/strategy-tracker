import { DomainError, type ISODate, type RunState } from '@st/core'
import { normalizeSplitRatio } from '@st/market-data'
import { DEFAULT_MR_PARAMS, ageState } from '@st/strategies'
import { applyMrSplit } from './mr/split'
import type { HeldSplit } from './run-split-hold'
import { fillsAfter, prefillFor, runFillDays, sharesBefore, type SplitAnswerRepos, type SplitRunRef } from './run-split-view'
import type { NewLedgerEntry } from './repo-types'
import type { AnswerWrites, RunRestore, RunSplitAnswerRow, SplitAnswerKind, SplitEventWrite } from './run-split-types'
import { near } from './split-calendar'
import { figuresAnswer } from './split-open-find'
import { hasQuestion, openSplitFor, type OpenSplit, type OpenSplitRead } from './split-open'
import { todayEt } from './ny-time'
import { withRunLock } from './run-lock'
import { hasUnbookedFills } from './run-split-unbooked'
import { parseState, serializeState } from './mr/state-json'

export { findSplitRun, splitView } from './run-split-view'
export type { FillDay, SplitAnswerRepos, SplitPrefill, SplitRunRef, SplitView } from './run-split-view'

/**
 * What the owner (or a button) answers: `sharesBefore` is the balance the figures were worked out from. `confirmed` stores the pre-fill of the
 * moment (a `sharesAfter` and a `cashInLieuCents` sent are what the owner was shown, and a pre-fill that differs is `split-stale`);
 * `edited` needs `sharesAfter >= 1` and `cashInLieuCents >= 0` (both 0 for a run with no shares before the split), and stores the ratio entered in lowest terms (`numerator` after, `denominator` before: both or
 * neither; a hold with a ratio keeps its own when none is entered, a hold with none is refused `split-ratio-needed` without one); `none` stores
 * no figures.
 */
export interface SplitAnswerInput {
  effectiveOn: ISODate; kind: Exclude<SplitAnswerKind, 'auto'>; sharesAfter?: number; cashInLieuCents?: number; sharesBefore: number
  numerator?: number; denominator?: number
}

/** The ratio of an answer in lowest terms, null when none is entered; both parts whole, 1 or more, within `MAX_SPLIT_PART` once reduced, and not equal. */
function enteredRatio(input: SplitAnswerInput): { numerator: number; denominator: number } | null {
  if (input.numerator === undefined && input.denominator === undefined) return null
  const ratio = isCount(input.numerator, 1) && isCount(input.denominator, 1) ? normalizeSplitRatio(input.numerator, input.denominator) : null
  if (ratio === null) throw new DomainError('invalid-split-answer', 'a ratio needs both numbers, whole, 1 or more, in lowest terms within a million, and not equal')
  return ratio
}

/** A state as its stored string reads back, so two states compare by what is kept. */
const normalized = (state: RunState): string => serializeState(parseState(serializeState(state)))

/** A state without its ages and its forced exits: what the morning's ageing (`ageState`) leaves alone. */
const books = (state: RunState): string =>
  normalized({ ...state, ages: {}, buckets: state.buckets.map((b) => (b.state === 'force_sell' ? { ...b, state: 'held' as const } : b)) })

const isCount = (n: unknown, min: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= min

const ratioNeeded = (): DomainError => new DomainError('split-ratio-needed', 'the split has no ratio: enter it with edited figures, or answer that there was no split')

const answerOf = async (repos: SplitAnswerRepos, run: SplitRunRef, id: number): Promise<RunSplitAnswerRow> =>
  (await repos.runSplitRepo.listForRun(run.id)).find((a) => a.id === id)!

/** The ledger row of an answer's cash in lieu (negative on a take-back); null for 0. */
function lieuEntry(runId: number, answerId: number, effectiveOn: ISODate, cents: number, takeBack = false): NewLedgerEntry | null {
  if (cents === 0) return null
  return { runId, kind: 'split', amountCents: takeBack ? -cents : cents, ref: JSON.stringify({ answerId, effectiveOn, ...(takeBack ? { takeBack: true } : {}) }) }
}

/**
 * What an answer writes with its row: the "no split" of this split that it takes the place of, and the run's event of it, closed as `answered`.
 * A run that was not stopped has no event: one is stored first, so that a later read knows the answer came after what was found.
 */
async function answerWrites(
  repos: SplitAnswerRepos, run: SplitRunRef, read: OpenSplitRead, open: OpenSplit, at: number,
  { activate, ordersWait = false }: { activate: boolean; ordersWait?: boolean },
): Promise<AnswerWrites> {
  const events = read.events.filter((e) => near(e.effectiveOn, open.effectiveOn))
  const event = events.find((e) => e.closedAt === null) ?? events[0]
  if (event === undefined) {
    await repos.splitEventRepo.put({
      runId: run.id, effectiveOn: open.effectiveOn, found: open.found, numerator: open.numerator, denominator: open.denominator, seen: open.seen,
      was: run.status === 'paused' ? 'paused' : 'active', openedAt: at, toldAt: null, askedAt: null, voidedIds: [], ordersWait: false,
      hadFills: false, closedAt: null, closedBy: null,
    })
  }
  return {
    replaces: read.answers.find((a) => a.kind === 'none' && near(a.effectiveOn, open.effectiveOn))?.id,
    closes: {
      effectiveOn: event?.effectiveOn ?? open.effectiveOn, closedBy: 'answered', at, found: open.found,
      numerator: open.numerator, denominator: open.denominator, activate, ordersWait,
    },
  }
}

/**
 * Answers the run's open split and closes its event; a run the split paused is active again. Refuses `split-not-held` (no open split, not the
 * input's day, or a removed split, which has nothing to answer), `split-answered` (an answer with figures stands), `split-ratio-needed` (the
 * split has no ratio and the answer is a Confirm or an `edited` one without a ratio), `split-fills-after` (C8: figures, and fills dated on or
 * after the day exist), `split-stale` (`sharesBefore` is not the run's shares before the split). Mean reversion (not `none`) stores the state it
 * replaced in `stateBefore`, saves `applyMrSplit`'s state and books one `split` ledger row for the cash in lieu, all in the transaction of the
 * answer (`insertWithState`); Value Rebalancing stores the row only and reads its books through it. `at` is epoch seconds. Under the run lock.
 */
export function answerSplit(repos: SplitAnswerRepos, run: SplitRunRef, input: SplitAnswerInput, today: ISODate, at: number): Promise<RunSplitAnswerRow> {
  return withRunLock(run.id, async () => {
    if (input.kind === 'edited' && !(isCount(input.sharesAfter, 0) && isCount(input.cashInLieuCents, 0))) {
      throw new DomainError('invalid-split-answer', 'edited figures need whole shares after and cash in lieu of 0 or more')
    }
    const entered = enteredRatio(input)
    const read = await openSplitFor(repos, run, today)
    const { open, answers, splits } = read
    if (open === null || open.effectiveOn !== input.effectiveOn) throw new DomainError('split-not-held', `the run is not held for the split of ${input.effectiveOn}`)
    if (figuresAnswer(answers, open.effectiveOn) !== undefined) throw new DomainError('split-answered', `the split of ${open.effectiveOn} was answered`)
    if (open.found === 'removed') throw new DomainError('split-not-held', `the split of ${open.effectiveOn} was removed: there is nothing to answer`)
    if (open.numerator === null && (input.kind === 'confirmed' || (input.kind === 'edited' && entered === null))) throw ratioNeeded()
    const after = input.kind === 'none' ? [] : await fillsAfter(repos, run, open.effectiveOn)
    if (after.length > 0) {
      const count = after.reduce((n, d) => n + d.count, 0)
      throw new DomainError('split-fills-after',
        `${count} ${count === 1 ? 'fill is' : 'fills are'} dated on or after the split of ${open.effectiveOn}: ${after.map((d) => `${d.count} on ${d.date}`).join(', ')}`)
    }
    const before = await sharesBefore(repos, run, open.effectiveOn, answers)
    if (before !== input.sharesBefore) throw new DomainError('split-stale', `the run holds ${before} shares before the split, not ${input.sharesBefore}`)

    let sharesAfter: number | null = null
    let cash = 0
    if (input.kind === 'edited') {
      sharesAfter = input.sharesAfter!
      cash = input.cashInLieuCents!
      if (before === 0 && (sharesAfter !== 0 || cash !== 0)) throw new DomainError('invalid-split-answer', 'a run with no shares before the split has no shares and no cash after it')
      if (before > 0 && sharesAfter === 0) throw new DomainError('invalid-split-answer', 'edited figures need whole shares after, 1 or more')
    } else if (input.kind === 'confirmed') {
      const p = await prefillFor(repos, run, open, before, { answers, splits, today })
      if (p.sharesAfter === null || p.cashInLieuCents === null) throw ratioNeeded()
      if (input.cashInLieuCents !== undefined && input.cashInLieuCents !== p.cashInLieuCents) {
        throw new DomainError('split-stale', `the cash in lieu is ${p.cashInLieuCents} cents now, not the ${input.cashInLieuCents} shown`)
      }
      if (input.sharesAfter !== undefined && input.sharesAfter !== p.sharesAfter) {
        throw new DomainError('split-stale', `the split leaves ${p.sharesAfter} shares now, not the ${input.sharesAfter} shown`)
      }
      sharesAfter = p.sharesAfter
      cash = p.cashInLieuCents
    }
    const state = run.strategy === 'mr' && input.kind !== 'none' && before > 0 ? await repos.bucketRepo.loadState(run.id) : null
    const ratio = input.kind === 'edited' && entered !== null ? entered : { numerator: open.numerator, denominator: open.denominator }
    const row = {
      runId: run.id, ticker: run.ticker, effectiveOn: open.effectiveOn, ...ratio, kind: input.kind,
      sharesAfter, cashInLieuCents: cash, sharesBefore: before, stateBefore: state === null ? null : serializeState(state),
    }
    // A VR ladder in the new terms is owed from this write on, so that it still goes out when the send after the answer never runs.
    const and = await answerWrites(repos, run, read, open, at, { activate: true, ordersWait: run.strategy === 'vr' && input.kind !== 'none' })
    const id = state === null
      ? await repos.runSplitRepo.insert(row, and)
      : await repos.runSplitRepo.insertWithState(
        row, applyMrSplit(state, { effectiveOn: open.effectiveOn, sharesBefore: before, sharesAfter: sharesAfter!, cashInLieuCents: cash }),
        (answerId) => lieuEntry(run.id, answerId, open.effectiveOn, cash), and,
      )
    return answerOf(repos, run, id)
  })
}

/**
 * Takes the answer back: the row goes and, in the same transaction, the split's event opens again, which pauses an active run. Refuses `split-answer-used` when the answer is not the run's newest (the last by
 * day, then id), when the run is closed, or when the run changed since it. Mean reversion: the stored state must be exactly what `applyMrSplit` made of
 * `stateBefore` (a fill, a pool edit or any other write fails that), or that state with other ages and forced exits (`ageState`: only they differ,
 * and they alone never refuse); and no order of the run is dated on or after the answer's own day (its New York day) and before `today`, except
 * those the answer cancelled with reason `split` (a held run gets no morning orders, so any other was planned on the new terms and may have
 * filled unbooked). The transaction that removes the row then also writes `stateBefore` back (aged to `today` in the second case), books the
 * reversing `split` ledger row, so the cash matches the ledger, and cancels the run's open orders dated `today` with reason `split` (the paused
 * run plans nothing). Value Rebalancing (and a mean reversion answer that stored no state): no fill dated on or after the answer's day
 * was booked after it, a VR fill by its creation time, an MR fill (its rows carry none) by existing at all, the same thing because C8 stores an
 * answer only while none exists; and for Value Rebalancing no cycle was opened since it, which the answer scaled. `split-answer-not-found` when
 * the run has no answer with this id. `at` is epoch seconds. Under the run lock.
 */
export function takeBackSplit(
  repos: SplitAnswerRepos, run: SplitRunRef, answerId: number, today: ISODate, at: number, maxAgeDays: number = DEFAULT_MR_PARAMS.maxAgeDays,
): Promise<void> {
  return withRunLock(run.id, async () => {
    const answers = await repos.runSplitRepo.listForRun(run.id)
    const answer = answers.find((a) => a.id === answerId)
    if (!answer) throw new DomainError('split-answer-not-found', `the run has no split answer ${answerId}`)
    const used = (why: string) => new DomainError('split-answer-used', why)
    if (answers.at(-1)!.id !== answer.id) throw used(`the split of ${answers.at(-1)!.effectiveOn} was answered after it`)
    if (run.status === 'closed') throw used('the run is closed')
    if (run.strategy === 'vr') {
      const cycle = await repos.vrCycleRepo.latest(run.id)
      if (cycle !== null && cycle.createdAt >= answer.createdAt) throw used('a cycle was opened after the answer')
    }
    if ((await runFillDays(repos, run)).some((f) => f.filledOn >= answer.effectiveOn && (f.createdAt === null || f.createdAt >= answer.createdAt))) {
      throw used(`a fill dated on or after ${answer.effectiveOn} was booked after the answer`)
    }
    if (run.strategy === 'mr') {
      const answeredOn = todayEt(new Date(answer.createdAtMs))
      // A held run gets no morning orders: any order of the answer's day on, other than those the answer itself cancelled, is on the new terms.
      const planned = (await repos.orderRepo.listForRunFrom(run.id, answeredOn)).filter((o) => o.tradeDate < today && !(o.status === 'cancelled' && o.cancelReason === 'split'))
      if (planned.length > 0) throw used(`orders went out on the new terms on ${planned[0]!.tradeDate}, after the answer of ${answeredOn}`)
    }
    let restore: RunRestore | undefined
    if (answer.stateBefore !== null) {
      const before = parseState(answer.stateBefore)
      const made = applyMrSplit(before, { effectiveOn: answer.effectiveOn, sharesBefore: answer.sharesBefore, sharesAfter: answer.sharesAfter!, cashInLieuCents: answer.cashInLieuCents })
      const current = await repos.bucketRepo.loadState(run.id)
      const restored = normalized(current) === normalized(made) ? before : books(current) === books(made) ? ageState(before, today, maxAgeDays) : null
      if (restored === null) throw used('the run changed after the answer')
      restore = { state: restored, ledger: lieuEntry(run.id, answer.id, answer.effectiveOn, answer.cashInLieuCents, true) }
    }
    await repos.runSplitRepo.remove(run.id, answer.id, await reopening(repos, run, answer, today, at), restore)
  })
}

/** The event a take-back opens: the run's event of the answered split, else what is found without the answer, else the answer's own day and ratio. */
async function reopening(repos: SplitAnswerRepos, run: SplitRunRef, answer: RunSplitAnswerRow, today: ISODate, at: number): Promise<SplitEventWrite> {
  const others = async () => (await repos.runSplitRepo.listForRun(run.id)).filter((a) => a.id !== answer.id)
  const read = await openSplitFor({ ...repos, runSplitRepo: { listForRun: others } }, run, today)
  const events = read.events.filter((e) => near(e.effectiveOn, answer.effectiveOn))
  const split = events.find((e) => e.closedAt === null) ?? events[0]
    ?? (read.open !== null && near(read.open.effectiveOn, answer.effectiveOn) ? read.open : null)
    ?? { effectiveOn: answer.effectiveOn, found: 'due' as const, numerator: answer.numerator, denominator: answer.denominator, seen: null }
  return {
    runId: run.id, effectiveOn: split.effectiveOn, found: split.found, numerator: split.numerator, denominator: split.denominator, seen: split.seen,
    was: run.status === 'paused' ? 'paused' : 'active', hadFills: (await fillsAfter(repos, run, split.effectiveOn)).length > 0, at,
    ...(run.strategy === 'mr' ? { voidMrDay: today } : {}),
  }
}

/**
 * C4: answers the split by itself (`auto`, 0 shares, 0 cash) and closes its event when the run holds no shares before the split and has no fill
 * dated on or after its day; the run stays paused. Null when the split is no longer the run's open one, has no ratio (it is asked instead) or
 * nothing to answer, or the run holds shares or has such fills, or may have a fill before the split not booked yet (`hasUnbookedFills`): the
 * owner answers those. `now` dates the event and the open capture choices (the clock by default). Under the run lock.
 */
export function answerAuto(repos: SplitAnswerRepos, run: SplitRunRef, hold: HeldSplit, today: ISODate, now: Date = new Date()): Promise<RunSplitAnswerRow | null> {
  return withRunLock(run.id, async () => {
    const read = await openSplitFor(repos, run, today)
    const { open, answers } = read
    if (open === null || open.effectiveOn !== hold.effectiveOn || open.numerator === null || !hasQuestion(run.strategy, open, answers, [])) return null
    if ((await fillsAfter(repos, run, open.effectiveOn)).length > 0) return null
    if ((await sharesBefore(repos, run, open.effectiveOn, answers)) !== 0) return null
    if (await hasUnbookedFills(repos, run, open.effectiveOn, now)) return null
    const id = await repos.runSplitRepo.insert({
      runId: run.id, ticker: run.ticker, effectiveOn: open.effectiveOn, numerator: open.numerator, denominator: open.denominator, kind: 'auto',
      sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0, stateBefore: null,
    }, await answerWrites(repos, run, read, open, Math.floor(now.getTime() / 1000), { activate: false }))
    return answerOf(repos, run, id)
  })
}
