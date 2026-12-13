import type { LangSource } from '@st/telegram/i18n'
import { spyOn } from 'bun:test'
import { todayEt } from '../src/wire/deps'
import { makeIbActions, type IbActionDeps } from '../src/wire/ib-actions'
import { makeFakes } from './http-fakes'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, assumedKit, assumedRun } from './ib-assumed-fixture'
import { FRI, WED_AM, sellAtClose } from './ib-assumed-http-fixture'

type Fakes = ReturnType<typeof makeFakes>
export interface Sent { chatId: string; text: string; extra?: Record<string, unknown> }

/** The data of the Confirm button of a cycle-end warning (the first button of its keyboard); empty for a message without one. */
export function confirmDataOf(message: Sent): string {
  const markup = message.extra?.reply_markup as { inline_keyboard?: { callback_data: string }[][] } | undefined
  return markup?.inline_keyboard?.[0]?.[0]?.callback_data ?? ''
}

/** Tuesday 2026-12-08 at 10:00 New York, and at 04:15, before the 04:30 job. */
export const TUE_AM = '2026-12-08T15:00:00Z'
export const TUE_0415 = '2026-12-08T09:15:00Z'

/**
 * An IB run (the assumed-fills run by default) behind the Telegram actions, with the clock at `at` (Wednesday 2026-12-09, 10:00 New York
 * by default) and the kit that seeds its days. `messages` holds every message sent, in order. `chats` are the allowed chats, `c1` alone by
 * default: a press only ever comes from one of them.
 */
export async function fillsSetup(o: { lang?: LangSource; at?: string; chats?: string[]; create?: (f: Fakes) => Promise<number> } = {}) {
  const f = makeFakes()
  const runId = await (o.create ?? assumedRun)(f)
  const kit = assumedKit(f, runId)
  const at = o.at ?? WED_AM
  const messages: Sent[] = []
  let clockReads = 0
  const deps: IbActionDeps = {
    repos: f.repos, allowedChatIds: o.chats ?? ['c1'], lang: o.lang ?? 'en', today: () => todayEt(new Date(at)), now: () => { clockReads++; return new Date(at) },
    send: async (chatId, text, extra) => { messages.push(extra === undefined ? { chatId, text } : { chatId, text, extra }) },
  }
  const actions = makeIbActions(deps)
  return {
    f, runId, ...kit, messages, deps,
    /** `shares` bought at $31.50 on the run's first day. */
    hold: (shares: number) => kit.fill('buy', shares, 315_000n, A_START),
    /** A press of "Filled as assumed" under a message whose newest unflagged assumed day was `through`. */
    press: (through: string, chatId = 'c1') => actions.onIbAction(chatId, `ib:f:${runId}:${through}`),
    /** A press of Confirm under the newest warning (sent for `through`) that a press of "Filled as assumed" would end the cycle: the data is the one on its keyboard. */
    confirm: (through: string, chatId = 'c1') => {
      const warning = messages.findLast((m) => m.extra !== undefined && confirmDataOf(m).startsWith(`ib:fc:${runId}:${through}:`))
      if (warning === undefined) throw new Error(`no cycle-end warning for ${through} was sent`)
      return actions.onIbAction(chatId, confirmDataOf(warning))
    },
    pressData: (data: string) => actions.onIbAction('c1', data),
    /** Stores the reference price of `day`: with it that day's orders are final. */
    ref: (day: string, price: bigint) => f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: day, price, source: 'premarket' }),
    texts: () => messages.map((m) => m.text),
    /** How often the clock was read. */
    clockReads: () => clockReads,
    marks: () => f.ib.settled.map((d) => [d.tradeDate, d.how]),
    logRows: () => f.ib.logs.map((l) => [l.kind, l.tradeDate]),
    /** A copy of everything a press can change: a press that does nothing leaves it equal. */
    stored: () => structuredClone({ fills: f.ib.fills, settled: f.ib.settled, cycles: f.ib.cycles, logs: f.ib.logs, notifications: f.notifications }),
  }
}
export type FillsSetup = Awaited<ReturnType<typeof fillsSetup>>

/**
 * 100 shares booked. The Friday's close fills a market-on-close sell of 10; on 12-07 the high reaches the take-profit sell of 75 and the
 * close fills the main buy of 12; no order sent on 12-08 is reached by its close.
 */
export async function threeDays(s: FillsSetup): Promise<void> {
  await s.hold(100)
  await s.sent(FRI, sellAtClose(10))
  await s.close(FRI, 312_000n)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 365_000n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
}

/** Runs `fn` with console.error captured, and answers what was logged. */
export async function logged(fn: () => Promise<void>): Promise<unknown[][]> {
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    await fn()
    return errors.mock.calls.map((c) => [...c])
  } finally {
    errors.mockRestore()
  }
}
