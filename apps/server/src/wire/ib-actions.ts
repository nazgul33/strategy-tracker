import { DomainError, isIsoDate, type ISODate } from '@st/core'
import { buildIbCycleEndKeyboard } from '@st/telegram'
import { langOf, t, type Lang, type LangSource } from '@st/telegram/i18n'
import { renderIbCycleEndBlocked, renderIbCycleEnds } from '@st/telegram/ib'
import { renderTodayAnswer } from '@st/telegram/split-pause'
import { addIbCorrection, type IbAnswerDeps } from '../domain/ib/corrections'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import { settleAsAssumed, type IbSettleResult } from '../domain/ib/settle'
import { IbClosedAfterError, IbCycleEndBlockedError, IbCycleEndsError } from '../domain/ib/write-errors'
import type { SplitPauseRepos } from '../domain/split-pause-types'
import { parseId } from '../http/params'
import type { BroadcastDeps } from './broadcast'
import { afterSplitAnswer, afterWrite, type IbAfterWriteDeps } from './ib-after-write'
import type { IbOpenAnswer } from './ib-market-open'
import type { IbWaitingSendDeps } from './ib-waiting-send'
import { sendIfWoken } from './ib-woken'
import type { SplitHooks } from './run-resume'
import { openSplitEvents } from './split-events'

export interface IbActionDeps {
  repos: SplitPauseRepos & IbPlanDeps['repos'] & IbAnswerDeps['repos'] & Pick<IbWaitingSendDeps['repos'], 'ibDayNoticeRepo'> & Pick<BroadcastDeps<number>, 'notificationRepo'>
  /** Where orders messages go. A press only ever comes from one of them. */
  allowedChatIds: string[]
  /** `extra` is the inline keyboard of an orders message. */
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource
  today: () => string
  now?: () => Date
  /** The provider's price of today, for the first orders a press sends (`sendWaitingOrders`); left out, they go out only on a stored price. */
  fetchPriceOfToday?: IbWaitingSendDeps['fetchPriceOfToday']
  /** "The market is open" (`openMarket` of the wiring); left out, a press of it answers that it did not work. */
  openMarket?: (runId: number) => Promise<IbOpenAnswer>
  /** Today's orders of a run "Split as assumed" wakes; left out, the reply says that none went out. */
  splitHooks?: SplitHooks
}

const SPLIT_ANSWER = /^ib:s:(\d+):(\d{4}-\d{2}-\d{2})$/
const FILLS_ANSWER = /^ib:f:(\d+):(\d{4}-\d{2}-\d{2})$/
// The second press: Confirm under the warning that a press would end the cycle, and Cancel.
// The data carries the token of the warning's end (`ib:fc:<run>:<day>:<token>`); a button sent before the token existed has none.
const SPLIT_CONFIRM = /^ib:sc:(\d+):(\d{4}-\d{2}-\d{2})(?::([0-9a-f]{12}))?$/
const FILLS_CONFIRM = /^ib:fc:(\d+):(\d{4}-\d{2}-\d{2})(?::([0-9a-f]{12}))?$/
const CANCEL = /^ib:x:(\d+)$/
const MARKET_OPEN = /^ib:mo:(\d+):(\d{4}-\d{2}-\d{2})$/

/** A reply for the chat; `extra` is its inline keyboard. */
interface Reply { text: string; extra?: Record<string, unknown> }

/** What a settle did, as the reply says it: the days booked, or that nothing is left up to the day the button named, then the days it left. */
function settledText(run: IbRunRow, through: ISODate, res: IbSettleResult, lang: Lang): string {
  const item = (d: IbSettleResult['days'][number]) =>
    d.fills === 0 ? t('ib-settled-item-none', lang, { date: d.date })
      : d.fills === 1 ? t('ib-settled-item-one', lang, { date: d.date })
        : t('ib-settled-item', lang, { date: d.date, n: d.fills })
  const head = { name: run.name, ticker: run.ticker }
  const lines = [res.days.length === 0 ? t('ib-settled-nothing', lang, { ...head, date: through }) : t('ib-settled', lang, { ...head, list: res.days.map(item).join(', ') })]
  if (res.left.length > 0) lines.push(t('ib-settled-left', lang, { list: res.left.map((d) => d.date).join(', ') }))
  return lines.join('\n')
}

/** Whether a Confirm carried a token ('' is a button sent before the deploy; null is a plain press). */
const hadToken = (confirm: string | null): boolean => confirm !== null && confirm !== ''

export function makeIbActions(deps: IbActionDeps): { onIbAction(chatId: string, cbData: string): Promise<void> } {
  const { repos } = deps
  const afterDeps = {
    repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.lang, today: deps.today, now: deps.now, fetchPriceOfToday: deps.fetchPriceOfToday,
  } satisfies IbAfterWriteDeps

  /**
   * The reply to a press that would end the cycle: the warning with the days its acceptance books under Confirm (`confirmData` and the end's
   * token) and Cancel, or, when a day cannot be booked yet, the reply that lists them with no buttons. `changed`: the press was a Confirm that
   * carried a token, so the end differs from the one it named, and the warning says so (a button sent before the token existed named none).
   * Null for any other error.
   */
  function cycleEndReply(run: IbRunRow, e: unknown, confirmData: string, changed: boolean, lang: Lang): Reply | null {
    const head = { name: run.name, ticker: run.ticker }
    if (e instanceof IbCycleEndsError) {
      const labels = { confirm: t('ib-cycle-end-confirm', lang), cancel: t('ib-cycle-end-cancel', lang) }
      return { text: renderIbCycleEnds({ ...head, seq: e.seq, endsOn: e.endsOn, book: e.book, leaves: e.leaves, changed }, lang), extra: { reply_markup: buildIbCycleEndKeyboard(run.id, `${confirmData}:${e.token}`, labels) } }
    }
    if (e instanceof IbCycleEndBlockedError) return { text: renderIbCycleEndBlocked({ ...head, seq: e.seq, days: e.days }, lang) }
    return null
  }

  /**
   * Books the recorded split of that day as the run's answer and answers the reply for the chat. Never throws. `answered` is the run when the
   * answer was booked: only then can a morning's skipped orders be waiting for it. `confirm`: the owner pressed Confirm under the warning that
   * the answer ends the cycle, with the token on its button ('' for a button that had none); null for the plain press.
   */
  async function answerSplit(runId: number, effectiveOn: string, confirm: string | null, lang: Lang): Promise<Reply & { answered?: IbRunRow }> {
    let run: IbRunRow | null = null
    let recorded: { numerator: number; denominator: number } | undefined
    try {
      run = await repos.ibRunRepo.get(runId)
      if (!run) return { text: t('ib-split-gone', lang) }
      // The answer takes the recorded ratio, so the reply is worded from the record read before booking.
      recorded = (await repos.priceSplitRepo.listForTicker(run.ticker)).find((s) => s.effectiveOn === effectiveOn)
      if (recorded === undefined) return { text: t('ib-split-gone', lang) }
      const id = await addIbCorrection(run, { kind: 'split', effectiveOn }, { repos, now: nyNowOf(deps) }, confirm !== null ? { acceptCycleEnd: confirm } : {})
      // Only a "no split" answer can store no row; a split answer always has an id.
      if (id === null) throw new Error(`ib split answer of ${effectiveOn} stored no row`)
      return { text: t('ib-split-confirmed', lang, { name: run.name, ticker: run.ticker, num: recorded.numerator, den: recorded.denominator, date: effectiveOn }), answered: run }
    } catch (e) {
      const reply = run ? cycleEndReply(run, e, `ib:sc:${runId}:${effectiveOn}`, hadToken(confirm), lang) : null
      if (reply) return reply
      if (e instanceof IbClosedAfterError && run) return { text: t('ib-closed-after', lang, { name: run.name, ticker: run.ticker, date: e.closedOn }) }
      const kind = e instanceof DomainError ? e.kind : null
      // On this path a refusal on the morning the cycle before ended on means the split was answered already (the answer is what ended it).
      if (kind === 'ib-split-answered' || kind === 'ib-end-morning-closed') return { text: t('ib-split-already', lang) }
      if (kind === 'ib-no-recorded-split') return { text: t('ib-split-gone', lang) }
      if (kind === 'ib-split-answer-first' && run && recorded) {
        const { numerator: num, denominator: den } = recorded
        return { text: t('ib-split-answer-first', lang, { name: run.name, ticker: run.ticker, num, den, date: effectiveOn }) }
      }
      console.error('ib action failed:', { runId, effectiveOn }, kind ?? String(e))
      return { text: t('ib-action-failed', lang) }
    }
  }

  /**
   * Settles the unflagged assumed days up to `through` as assumed and answers the reply for the chat. Never throws. `settled` is the run
   * when at least one day was settled: only then was anything written. `confirm`: as for `answerSplit`, under the warning that the settle
   * ends the cycle.
   */
  async function settleFills(runId: number, through: ISODate, confirm: string | null, lang: Lang): Promise<Reply & { settled: IbRunRow | null }> {
    let run: IbRunRow | null = null
    try {
      const now = nyNowOf(deps)
      run = await repos.ibRunRepo.get(runId)
      if (!run) return { text: t('ib-settled-gone', lang), settled: null }
      const res = await settleAsAssumed(run, through, { repos, now }, confirm !== null ? { acceptCycleEnd: confirm } : undefined)
      return { text: settledText(run, through, res, lang), settled: res.days.length > 0 ? run : null }
    } catch (e) {
      const reply = run ? cycleEndReply(run, e, `ib:fc:${runId}:${through}`, hadToken(confirm), lang) : null
      if (reply) return { ...reply, settled: null }
      if (e instanceof IbClosedAfterError && run) return { text: t('ib-closed-after', lang, { name: run.name, ticker: run.ticker, date: e.closedOn }), settled: null }
      const kind = e instanceof DomainError ? e.kind : null
      const refusal = kind === 'ib-settle-with-later' ? 'ib-settled-with-later' : kind === 'ib-settle-flagged-first' ? 'ib-settled-flagged-first' : null
      if (run && refusal) return { text: t(refusal, lang, { name: run.name, ticker: run.ticker }), settled: null }
      console.error('ib action failed:', { runId, through }, kind ?? String(e))
      return { text: t('ib-settle-failed', lang), settled: null }
    }
  }

  /** The reply to "The market is open", after whatever its pass sent; a button of another day runs nothing. Never throws. */
  async function marketOpenReply(runId: number, day: string, lang: Lang): Promise<string> {
    try {
      if (day !== nyNowOf(deps).today) return t('ib-market-open-over', lang)
      if (!deps.openMarket) return t('ib-action-failed', lang)
      const answer = await deps.openMarket(runId)
      const run = answer === 'sent' || answer === 'no-orders' ? await repos.ibRunRepo.get(runId) : null
      if (!run) return t('ib-market-open-over', lang)
      return t(answer === 'sent' ? 'ib-market-open-sent' : 'ib-market-open-none', lang, { name: run.name, ticker: run.ticker })
    } catch (e) {
      console.error('ib action failed:', { runId, day }, String(e))
      return t('ib-action-failed', lang)
    }
  }

  async function onFills(chatId: string, runId: number, through: ISODate, confirm: string | null, lang: Lang): Promise<void> {
    const { text, extra, settled } = await settleFills(runId, through, confirm, lang)
    await (extra === undefined ? deps.send(chatId, text) : deps.send(chatId, text, extra))
    if (settled) await afterWrite(settled, afterDeps, 'a settle')
  }

  // The reply is sent outside the booking's error handling: a reply that cannot be sent is thrown to the bot, not followed by a second line.
  async function onIbAction(chatId: string, cbData: string): Promise<void> {
    const lang = langOf(deps.lang)
    const cancel = CANCEL.exec(cbData)
    if (cancel) {
      await deps.send(chatId, t(parseId(cancel[1]!) === null ? 'ib-action-failed' : 'ib-cycle-end-cancelled', lang))
      return
    }
    const open = MARKET_OPEN.exec(cbData)
    const openRun = open ? parseId(open[1]!) : null
    if (open && openRun !== null) {
      await deps.send(chatId, await marketOpenReply(openRun, open[2]!, lang))
      return
    }
    const split = SPLIT_ANSWER.exec(cbData) ?? SPLIT_CONFIRM.exec(cbData)
    const m = split ?? FILLS_ANSWER.exec(cbData) ?? FILLS_CONFIRM.exec(cbData)
    const runId = m ? parseId(m[1]!) : null
    const day = m?.[2]
    const confirm = cbData.startsWith('ib:sc:') || cbData.startsWith('ib:fc:') ? (m?.[3] ?? '') : null
    if (runId === null || !isIsoDate(day)) await deps.send(chatId, t(cbData.startsWith('ib:f:') || cbData.startsWith('ib:fc:') ? 'ib-settle-failed' : 'ib-action-failed', lang))
    else if (split) {
      const { text, extra, answered } = await answerSplit(runId, day, confirm, lang)
      const today = answered ? await sendIfWoken(repos, deps.splitHooks, answered) : undefined
      const said = today === undefined ? text : [text, t('ib-split-goes-on', lang), renderTodayAnswer(today, lang, answered!.ticker)].join('\n')
      await (extra === undefined ? deps.send(chatId, said) : deps.send(chatId, said, extra))
      // A morning skipped for the split waits for this answer: its orders, or the notice of orders already sent, follow the reply.
      if (answered) {
        await afterSplitAnswer(answered.ticker, afterDeps, 'a split answer')
        // A run the press did not wake may be stopped by a split he has not heard of.
        if (answered.pauseCause === 'split' && today === undefined) await openSplitEvents(afterDeps, answered.ticker)
      }
    } else await onFills(chatId, runId, day, confirm, lang)
  }

  return { onIbAction }
}
