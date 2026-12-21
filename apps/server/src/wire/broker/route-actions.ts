import { renderRouteAnswer, type RouteAnswer } from '@st/telegram/broker'
import { langOf, type LangSource } from '@st/telegram/i18n'
import type { AnswerOutcome } from '../../domain/broker/routing'
import type { BrokerPanel } from './panel'

const ROUTE_PRESS = /^bk:f:(\d+):(\d+)$/
const MAX_ID = 2 ** 31 - 1

/** The reply for an outcome; the order's number and ticker and the run names come from the panel. */
function answerOf(outcome: AnswerOutcome, info: { orderNo: string; ticker: string; runs: { id: number; name: string }[] }): RouteAnswer {
  const { orderNo } = info
  const name = (id: number): string => info.runs.find((r) => r.id === id)?.name ?? ''
  switch (outcome.kind) {
    case 'now': return outcome.route === 'run'
      ? { kind: 'run', orderNo, runId: outcome.runId, name: name(outcome.runId), n: outcome.written }
      : { kind: 'personal', orderNo }
    case 'before':
      if (outcome.route === 'run' && outcome.runId !== null) return { kind: 'already-run', orderNo, runId: outcome.runId, name: name(outcome.runId) }
      return outcome.route === 'personal' ? { kind: 'already-personal', orderNo } : { kind: 'failed', orderNo }
    case 'stale': return { kind: 'stale', orderNo, ticker: info.ticker }
    case 'no-ask': return { kind: 'failed', orderNo }
  }
}

export function makeBrokerRouteActions(deps: {
  panel: BrokerPanel; allowedChatIds: string[]; send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: LangSource; log: (line: string) => void
}): { onBrokerAction(chatId: string, data: string): Promise<void> } {
  return {
    /** `bk:f:<orderId>:<runId>`, run id 0 for Personal. Any other shape is logged and ignored, a chat that is not allowed gets nothing. */
    async onBrokerAction(chatId, data) {
      if (!deps.allowedChatIds.includes(chatId)) return
      const m = ROUTE_PRESS.exec(data)
      const orderId = m ? Number(m[1]) : 0
      const runId = m ? Number(m[2]) : -1
      if (!m || orderId < 1 || orderId > MAX_ID || runId > MAX_ID) {
        deps.log(`bk press ignored: malformed`)
        return
      }
      let answer: RouteAnswer
      try {
        const outcome = await deps.panel.answer(null, orderId, runId === 0 ? { route: 'personal' } : { route: 'run', runId })
        const info = await deps.panel.routeInfo(orderId) ?? { orderNo: String(orderId), ticker: '', runs: [] }
        answer = answerOf(outcome, info)
      } catch (e) {
        deps.log(`bk press failed: ${e instanceof Error ? e.name : 'error'}`)
        answer = { kind: 'failed', orderNo: String(orderId) }
      }
      await deps.send(chatId, renderRouteAnswer(answer, langOf(deps.lang)))
    },
  }
}
