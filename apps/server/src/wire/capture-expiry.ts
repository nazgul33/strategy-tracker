import { langOf, t } from '@st/telegram/i18n';
import type { LangSource } from '@st/telegram/i18n';

export type Expired = { chatId: string; unanswered: number }[];

// One line per chat saying how many screenshots expired unanswered. A line that cannot be sent is logged and
// never stops the caller: the report is the least important thing a handler does.
export function makeExpiryReporter(deps: { lang: LangSource; send(chatId: string, text: string): Promise<void> }): (expired: Expired) => Promise<void> {
  return async (expired) => {
    for (const { chatId, unanswered } of expired) {
      if (unanswered <= 0) continue;
      try {
        await deps.send(chatId, t('capture-expired', langOf(deps.lang), { n: unanswered }));
      } catch (e) {
        console.error('[capture] reporting expired screenshots failed:', String(e).slice(0, 300));
      }
    }
  };
}
