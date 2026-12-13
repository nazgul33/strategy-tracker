import { langOf, t, type Lang, type LangSource } from '@st/telegram/i18n'
import type { RefusalAnswer } from '../pipeline/split-calendar-refusal'

export interface SplitCalendarActionDeps {
  answer: (token: string, kind: 'accept' | 'keep') => Promise<RefusalAnswer>
  send: (chatId: string, text: string) => Promise<void>
  lang: LangSource
}

const PRESS = /^sc:([ak]):([0-9a-f]{12})$/

function replyOf(a: RefusalAnswer, lang: Lang): string {
  switch (a.result) {
    case 'accepted': return t('calendar-refusal-accepted', lang, { missing: a.missing })
    case 'accepted-later': return t('calendar-refusal-accepted-later', lang)
    case 'kept': return t('calendar-refusal-kept', lang)
    case 'stale': return t('calendar-refusal-stale', lang, { state: t(a.none ? 'calendar-refusal-stale-none' : 'calendar-refusal-stale-newer', lang) })
  }
}

type Answer = SplitCalendarActionDeps['answer']

/**
 * An answer that does not exist yet: a press made before `ready` is called waits and is then answered by the function given to `ready`
 * (the bot starts polling before the server has what answers a refusal, and Telegram hands it the presses it held while the server was down).
 */
export function lateAnswer(): { answer: Answer; ready: (f: Answer) => void } {
  let resolve!: (f: Answer) => void
  const ready = new Promise<Answer>((r) => { resolve = r })
  return { answer: (token, kind) => ready.then((f) => f(token, kind)), ready: (f) => resolve(f) }
}

/** The bot's `sc:` presses (`sc:a:<token>` Accept, `sc:k:<token>` Keep): answers the refusal and replies in the pressing chat. Other data does nothing; never throws. */
export function makeSplitCalendarActions(deps: SplitCalendarActionDeps): { onSplitCalendarAnswer(chatId: string, cbData: string): Promise<void> } {
  return {
    async onSplitCalendarAnswer(chatId, cbData) {
      const m = PRESS.exec(cbData)
      if (m === null) return
      try {
        await deps.send(chatId, replyOf(await deps.answer(m[2]!, m[1] === 'a' ? 'accept' : 'keep'), langOf(deps.lang)))
      } catch (e) {
        console.error('[split-calendar] answer failed:', String(e))
        try {
          await deps.send(chatId, t('calendar-refusal-failed', langOf(deps.lang)))
        } catch (e2) {
          console.error('[split-calendar] the failure reply failed:', String(e2))
        }
      }
    },
  }
}
