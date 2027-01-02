import { isTradingDay, prevTradingDay } from '@st/calendar'
import { formatUsd, type ISODate } from '@st/core'
import { ibBooks, isPlacedTakeProfitLimit } from '@st/strategies/infinite-buying'
import { buildSplitHoldKeyboard, buildSplitHoldNoneKeyboard, buildSplitPauseKeyboard } from '@st/telegram'
import type { Lang } from '@st/telegram/i18n'
import { t } from '@st/telegram/i18n'
import type { SplitHoldRunView } from '@st/telegram/split-holds'
import { renderSplitHoldAnswer } from '@st/telegram/split-holds'
import { splitOrderText } from '@st/telegram/split-pause'
import { loadIbParts } from '../domain/ib/load'
import { orderDay, type NyNow } from '../domain/ib/order-day'
import { ordersOf } from '../domain/ib/sent-orders'
import { sliceOf } from '../domain/ib/slice'
import { splitAnswerOn } from '../domain/ib/splits'
import { etTime } from '../domain/ny-time'
import { autoAnswer, cancelListOf, cancelReachedHim, ordersStand } from '../domain/orders-out'
import { withRunLock } from '../domain/run-lock'
import { splitView, type SplitAnswerRepos, type SplitRunRef } from '../domain/run-split-answer'
import type { RunSplitAnswerRow, SplitEventRow } from '../domain/run-split-types'
import { fillsAfter, prefillFor, sharesBefore, type FillDay } from '../domain/run-split-view'
import { near } from '../domain/split-calendar'
import { askedSplit, hasQuestion, type OpenSplit, type SplitPauseRun } from '../domain/split-open'
import { figuresAnswer } from '../domain/split-open-find'
import type { SplitPauseRepos, TellWhat } from '../domain/split-pause-types'
import { ibShares } from './run-resume'

type NamedRepos = Pick<SplitAnswerRepos, 'runRepo' | 'vrRunRepo'>

/** The run and the split a stored answer is about: the label, the id and the run's name (read from its own strategy's repository). */
async function splitRunView(repos: NamedRepos, run: SplitRunRef, split: { effectiveOn: string; numerator: number | null; denominator: number | null }): Promise<SplitHoldRunView> {
  const row = run.strategy === 'mr' ? await repos.runRepo.get(run.id) : await repos.vrRunRepo.get(run.id)
  return { strategy: run.strategy === 'mr' ? 'MR' : 'VR', runId: run.id, name: row?.name ?? '', ticker: run.ticker, ...split }
}

/** The stored answer, worded for the owner. */
export async function storedAnswerText(repos: NamedRepos, run: SplitRunRef, answer: RunSplitAnswerRow, lang: Lang): Promise<string> {
  const view = await splitRunView(repos, run, answer)
  return renderSplitHoldAnswer({ ...view, kind: answer.kind, sharesBefore: answer.sharesBefore, sharesAfter: answer.sharesAfter, cashInLieuCents: answer.cashInLieuCents }, lang)
}

/** The ratio as a pause message names it: "2 for 1". */
export function pauseRatio(s: { numerator: number | null; denominator: number | null }, lang: Lang): string {
  return s.numerator === null || s.denominator === null
    ? `(${t('split-hold-ratio-unknown', lang)})`
    : t('split-pause-ratio', lang, { num: s.numerator, den: s.denominator })
}

/** The fills dated on or after the split, by day, with what to do about them. */
export const pauseFillsText = (days: readonly FillDay[], lang: Lang): string => t('split-pause-fills', lang, {
  days: days.map((d) => t('split-pause-fills-day', lang, { count: d.count, day: d.date })).join(', '),
})

/** The shares an MR or VR run counts now, over every fill and answer. */
export const sharesNow = (repos: SplitAnswerRepos, run: SplitRunRef, answers: readonly RunSplitAnswerRow[]): Promise<number> =>
  sharesBefore(repos, run, '9999-12-31', answers)

/** `ibShares` of the run as it is stored now. Takes the run lock. */
const ibSharesLocked = (repos: SplitPauseRepos, runId: number, now: NyNow): Promise<number> =>
  withRunLock(runId, async () => ibShares((await repos.ibRunRepo.get(runId))!, repos, now))

/** The shares an IB run counted with the removed split of the event still recorded. Writes nothing. */
async function ibSharesWith(repos: SplitPauseRepos, runId: number, event: SplitEventRow, today: ISODate): Promise<number> {
  const run = (await repos.ibRunRepo.get(runId))!
  const listed = await repos.priceSplitRepo.listForTicker(run.ticker)
  const removed = {
    ticker: run.ticker, effectiveOn: event.effectiveOn, numerator: event.numerator!, denominator: event.denominator!, source: 'owner' as const,
    recordedAt: '1970-01-01 00:00:00',
  }
  const parts = await loadIbParts(run, { ...repos, priceSplitRepo: { ...repos.priceSplitRepo, listForTicker: async () => [...listed, removed] } }, today)
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return 0
  const slice = sliceOf(parts, cycle)
  return ibBooks(slice.cycle, slice.fills, slice.corrections).shares
}

/** The sell limit of today that the broker keeps after the close, when no fill of it is booked. */
async function lateLimitLine(repos: SplitPauseRepos, runId: number, now: NyNow, lang: Lang): Promise<string | null> {
  const day = now.today
  if (!isTradingDay(day) || orderDay(now) === day || now.time >= '19:50') return null
  if ((await repos.ibDayCancelRepo.get(runId, day)) !== null) return null
  const parts = await repos.ibDayPlanRepo.forDates(runId, [day])
  const order = parts.flatMap((p) => ordersOf(p.ordersJson) ?? []).find(isPlacedTakeProfitLimit)
  if (order === undefined) return null
  if ((await repos.ibFillRepo.listForRun(runId)).some((f) => f.filledOn === day && f.orderKind === 'take-profit')) return null
  return t('split-pause-late-limit', lang, { order: `${order.shares} @ ${formatUsd(order.price!)}` })
}

export interface PauseMessage {
  text: string
  keyboard?: { inline_keyboard: { text: string; callback_data: string }[][] }
  /** The message carries the question of an MR or VR run. */
  asked: boolean
  /** The message is one that lists the orders to cancel (it may list none). */
  listed: boolean
  /** The orders out could not be read, so the list is missing. */
  listFailed: boolean
}

export interface PauseMessageInput {
  repos: SplitPauseRepos; run: SplitPauseRun; event: SplitEventRow; what: TellWhat
  ratioWas: { numerator: number; denominator: number } | null
  /** The run was told of its pause already: the question alone, with no cancel list. */
  questionOnly: boolean
  lang: Lang; now: NyNow
}

interface Body { lines: string[]; buttons?: PauseMessage['keyboard']; asked?: boolean }

const resumeButton = (run: SplitPauseRun, event: SplitEventRow, lang: Lang) =>
  buildSplitPauseKeyboard(run.id, event.effectiveOn, [{ press: 'r', label: t('split-pause-btn-resume', lang) }])

/** The event as the split it is about. */
export const splitOf = ({ effectiveOn, found, numerator, denominator, seen }: SplitEventRow): OpenSplit => ({
  effectiveOn, found, numerator, denominator, seen, recorded: found === 'recorded',
  source: found === 'due' ? 'calendar' : found === 'pending' ? 'pending' : found === 'removed' ? 'owner' : found === 'recorded' ? 'provider' : 'prices',
})

function headLine(i: PauseMessageInput): string {
  const { run, event, lang, ratioWas } = i
  const named = { ticker: run.ticker, id: run.id, name: run.name, day: event.effectiveOn, ratio: pauseRatio(event, lang) }
  // The body says what became of the split: a head that names one would contradict it.
  if (i.what === 'gone' || event.found === 'removed') return t('split-pause-head-plain', lang, named)
  if (ratioWas !== null) return t('split-pause-head-amended', lang, { ...named, was: pauseRatio(ratioWas, lang) })
  const { seen } = event
  if (event.found === 'jump' && seen !== null) {
    return t('split-pause-head-jump', lang, {
      ...named, before: formatUsd(seen.before), beforeOn: seen.beforeOn, after: formatUsd(seen.after),
      afterOn: seen.afterAt === null ? seen.afterOn : `${seen.afterOn}, ${etTime(new Date(seen.afterAt * 1000))}`,
      ratio: pauseRatio({ numerator: seen.ratioNum, denominator: seen.ratioDen }, lang),
    })
  }
  if (event.found === 'missing') {
    return t('split-pause-head-missing', lang, { ...named, days: `${prevTradingDay(event.effectiveOn)}, ${event.effectiveOn}` })
  }
  return t('split-pause-head', lang, named)
}

async function ibBody(i: PauseMessageInput): Promise<Body> {
  const { repos, run, event, lang, now } = i
  if (event.found === 'removed') {
    const before = await ibSharesWith(repos, run.id, event, now.today)
    const shares = await ibSharesLocked(repos, run.id, now)
    return { lines: [t('split-pause-removed-ib', lang, { day: event.effectiveOn, before, shares })], buttons: resumeButton(run, event, lang) }
  }
  if (event.found !== 'recorded') return { lines: [t('split-pause-ib-enter', lang)] }
  const shares = await ibSharesLocked(repos, run.id, now)
  if (splitAnswerOn(await repos.ibCorrectionRepo.listForRun(run.id), event.effectiveOn)?.kind === 'none') {
    return {
      lines: [t('split-pause-after-none', lang, { ticker: run.ticker, ratio: pauseRatio(event, lang), day: event.effectiveOn, shares })],
      buttons: buildSplitPauseKeyboard(run.id, event.effectiveOn, [
        { press: 'k', label: t('split-pause-btn-count', lang) }, { press: 's', label: t('split-pause-btn-sure', lang) },
      ]),
    }
  }
  return {
    lines: [shares === 0 ? t('split-pause-no-shares', lang) : t('split-pause-ib-recorded', lang, { shares })],
    buttons: resumeButton(run, event, lang),
  }
}

/** The question of an MR or VR run: its lines and buttons, by what is known of the split and of the run. */
async function question(i: PauseMessageInput, run: SplitRunRef, answers: readonly RunSplitAnswerRow[], listed = false): Promise<Body> {
  const { repos, event, lang, now } = i
  const day = event.effectiveOn
  const lines: string[] = []
  const before = await sharesBefore(repos, run, day, answers)
  if (event.found === 'recorded' && answers.some((a) => a.kind === 'none' && near(a.effectiveOn, day))) {
    lines.push(t('split-pause-after-none', lang, { ticker: run.ticker, ratio: pauseRatio(event, lang), day, shares: await sharesNow(repos, run, answers) }))
  }
  const noSplit = t('split-pause-btn-none', lang)
  const noneOnly = buildSplitHoldNoneKeyboard(run.id, day, noSplit)
  const after = await fillsAfter(repos, run, day)
  if (before === 0 && after.length > 0) return { lines: [...lines, pauseFillsText(after, lang)], buttons: noneOnly, asked: true }

  const view = await splitView(repos, run, now.today)
  const prefill = view.hold?.effectiveOn === day && view.prefill !== null
    ? view.prefill
    : await prefillFor(repos, run, splitOf(event), before, { answers, splits: await repos.priceSplitRepo.listForTicker(run.ticker), today: now.today })
  const known = event.found !== 'jump' && event.numerator !== null && event.denominator !== null
    && prefill.sharesAfter !== null && prefill.cashInLieuCents !== null
  // The cancel list above has said what to do about a fill, which is then said once.
  const ofNoShares = listed ? 'split-pause-ask-no-shares-listed' : 'split-pause-ask-no-shares-ratio'
  if (before === 0) lines.push(t(known ? ofNoShares : 'split-pause-ask-no-shares', lang))
  else lines.push(known ? t('split-pause-ask', lang, { before }) : t('split-pause-ask-no-ratio', lang))
  if (after.length > 0) lines.push(pauseFillsText(after, lang))
  if (!known || after.length > 0) return { lines, buttons: noneOnly, asked: true }
  const [shares, cents] = [prefill.sharesAfter!, prefill.cashInLieuCents!]
  if (cents !== 0) lines.push(t('split-pause-ask-lieu', lang, { shares, cash: formatUsd(BigInt(cents) * 100n) }))
  // With no shares there is no count to name: the button confirms the split itself.
  const confirm = before === 0 ? t('split-pause-btn-confirm', lang) : t('split-pause-btn-shares', lang, { shares })
  return { lines, buttons: buildSplitHoldKeyboard(run.id, day, cents, shares, { confirm, none: noSplit }), asked: true }
}

async function figuresBody(i: PauseMessageInput, run: SplitRunRef, listed: boolean): Promise<Body> {
  const { repos, event, lang } = i
  const answers = await repos.runSplitRepo.listForRun(run.id)
  if (hasQuestion(run.strategy, splitOf(event), answers, [])) return question(i, run, answers, listed)
  const answer = event.found === 'removed' ? figuresAnswer(answers, event.effectiveOn) : undefined
  const lines = answer === undefined ? [] : [t('split-pause-removed-answered', lang, { day: event.effectiveOn, shares: answer.sharesAfter ?? 0 })]
  return { lines, buttons: resumeButton(i.run, event, lang) }
}

const mrOrVr = (run: SplitPauseRun): SplitRunRef => ({ ...run, strategy: run.strategy as SplitRunRef['strategy'] })

/** What the run's event owes the owner now, as one message; null for nothing. */
export async function pauseMessage(i: PauseMessageInput): Promise<PauseMessage | null> {
  const { repos, run, event, what, lang, now } = i
  const open = event.closedAt === null
  const stays = run.status === 'paused' && run.pauseCause === null ? [t('split-pause-stays', lang)] : []
  const plain = (body: Body, list: readonly string[] = [], listed = false, listFailed = false): PauseMessage => ({
    text: [headLine(i), ...stays, ...list, ...body.lines].join('\n'), ...(body.buttons === undefined ? {} : { keyboard: body.buttons }),
    asked: body.asked === true, listed, listFailed,
  })

  if (what === 'gone') {
    if (event.closedBy !== 'gone' || run.status !== 'paused') return null
    return plain({ lines: [t('split-pause-gone', lang, { ticker: run.ticker })], buttons: resumeButton(run, event, lang) })
  }
  if (what === 'recorded') {
    if (!open) return null
    const denied = run.strategy === 'ib'
      && splitAnswerOn(await repos.ibCorrectionRepo.listForRun(run.id), event.effectiveOn)?.kind === 'none'
    return plain(denied ? await ibBody(i) : { lines: [t('split-pause-now-recorded', lang, { ticker: run.ticker })], buttons: resumeButton(run, event, lang) })
  }
  if (i.questionOnly) {
    if (run.strategy === 'ib' || !open) return null
    const answers = await repos.runSplitRepo.listForRun(run.id)
    return hasQuestion(run.strategy, splitOf(event), answers, []) ? plain(await question(i, mrOrVr(run), answers)) : null
  }
  const auto = open ? undefined : await autoAnswer(repos, run, event)
  if (!open && auto === undefined) return null

  // An IB run he paused himself has none to hear of.
  const ownPause = stays.length > 0
  // An IB day whose cancel message reached him (a removed split sends it just before this one) is not listed again.
  const told = run.strategy === 'ib' && await cancelReachedHim(repos, run.id, now.today)
  const listed = ordersStand(run.strategy, now) && !(run.strategy === 'ib' && (ownPause || told))
  const list: string[] = []
  let listFailed = false
  if (listed) {
    try {
      const { orders, unreadable } = await cancelListOf(repos, run, now, event)
      // MR and VR book no fill of the split's day while a split waits for its answer.
      const held = run.strategy !== 'ib' && (await askedSplit(repos, run, now.today)).hold !== null
      const filled = t(!held ? 'split-pause-filled' : ownPause ? 'split-pause-filled-after' : 'split-pause-filled-shot', lang)
      if (unreadable) list.push(t('ib-day-cancelled-unreadable', lang), filled)
      else if (orders.length > 0) {
        list.push(t('split-pause-cancel', lang, { orders: orders.map((o) => splitOrderText(o, lang)).join(', ') }), filled)
      }
    } catch (e) {
      listFailed = true
      console.error('split pause message without the orders out:', { runId: run.id }, String(e))
    }
  }
  if (run.strategy === 'ib' && !ownPause) {
    const late = await lateLimitLine(repos, run.id, now, lang)
    if (late !== null) list.push(late)
  }
  const body = auto !== undefined
    ? { lines: [t('split-pause-no-shares', lang)], buttons: resumeButton(run, event, lang) }
    : run.strategy === 'ib' ? await ibBody(i) : await figuresBody(i, mrOrVr(run), list.length > 0)
  return plain(body, list, listed, listFailed)
}
