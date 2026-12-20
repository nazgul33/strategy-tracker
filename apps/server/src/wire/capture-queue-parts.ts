import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';

import type { ChoiceAnswer, ChoiceFront } from '../domain/capture-choice';
import type { CaptureEvent, CaptureStrategy } from './capture-route';
import { STRATEGY_LABEL_KEYS } from './strategy-labels';

// The one table from a button's letter to the answer stored and the strategy taken in (none for Cancel).
// The legacy letter `b` is not in it: it is answered "expired".
export const CHOICES: ReadonlyMap<string, { answer: ChoiceAnswer; strategy: CaptureStrategy | null }> = new Map([
  ['m', { answer: 'mr', strategy: 'mr' }],
  ['v', { answer: 'vr', strategy: 'vr' }],
  ['i', { answer: 'ib', strategy: 'ib' }],
  ['x', { answer: 'cancel', strategy: null }],
]);

// A driver error can echo the SQL parameters, which here means the screenshot: log a short cut, never the object.
export const brief = (e: unknown): string => String(e).slice(0, 300);

// Whether the event says the take-in stored rows the owner has to decide on: pending fills, waiting VR and IB fills, or a
// conflict with a booked fill that has an open correction (listed in Pending). A duplicate, a rejected read, conflicts
// without an open correction and every refusal stored none.
export function storedRows(event: CaptureEvent): boolean {
  switch (event.type) {
    case 'outcome': {
      const o = event.outcome;
      if (typeof o !== 'object') return false;
      if ('pending' in o && o.pending.length > 0) return true;
      return 'conflicts' in o && o.conflicts.some((c) => c.matchedKind === 'booked' && c.correction?.status === 'open');
    }
    case 'vr-outcome':
    case 'ib-outcome': return event.outcome !== 'duplicate' && event.outcome.waiting > 0;
    default: return false;
  }
}

// Whether a stored `created_at` (UTC, `YYYY-MM-DD HH:MM:SS`) falls before the cutoff, which the database compares in whole seconds.
export const isOlder = (createdAt: string, cutoff: Date): boolean =>
  Date.parse(`${createdAt.replace(' ', 'T')}Z`) < Math.floor(cutoff.getTime() / 1000) * 1000;

// The run id must be the caption's FIRST token: `7`, `#7` or `/capture 7`.
// Anything else (e.g. a "NVDA 12/25" note) is an un-pinned photo.
export const pinnedRunOf = (caption?: string): number | null => {
  const m = /^(?:\/capture\s+)?#?(\d+)(?:\s|$)/.exec(caption?.trim() ?? '');
  return m ? Number(m[1]) : null;
};

// A reply to the photo when its message id is known; a deleted photo still gets the message.
export const replyTo = (messageId: number | null): Record<string, unknown> | undefined =>
  messageId === null ? undefined : { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } };

// The strategy question's reply options: its buttons, and a reply to the photo when its message id is known.
export const questionExtra = (front: Pick<ChoiceFront, 'id' | 'messageId'>, lang: Lang): Record<string, unknown> => {
  const labels = {
    mr: t(STRATEGY_LABEL_KEYS.mr, lang), vr: t(STRATEGY_LABEL_KEYS.vr, lang), ib: t(STRATEGY_LABEL_KEYS.ib, lang), cancel: t('capture-choice-cancel', lang),
  };
  return { reply_markup: buildChoiceKeyboard(String(front.id), labels), ...replyTo(front.messageId) };
};
