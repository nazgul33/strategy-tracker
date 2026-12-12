import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';

import type { ChoiceAnswer, ChoiceFront } from '../domain/capture-choice';
import type { CaptureStrategy } from './capture-route';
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

// The run id must be the caption's FIRST token: `7`, `#7` or `/capture 7`.
// Anything else (e.g. a "NVDA 12/25" note) is an un-pinned photo.
export const pinnedRunOf = (caption?: string): number | null => {
  const m = /^(?:\/capture\s+)?#?(\d+)(?:\s|$)/.exec(caption?.trim() ?? '');
  return m ? Number(m[1]) : null;
};

// The strategy question's reply options: its buttons, and a reply to the photo when its message id is known.
export const makeQuestionExtra = (lang: Lang) => (front: Pick<ChoiceFront, 'id' | 'messageId'>): Record<string, unknown> => {
  const labels = {
    mr: t(STRATEGY_LABEL_KEYS.mr, lang), vr: t(STRATEGY_LABEL_KEYS.vr, lang), ib: t(STRATEGY_LABEL_KEYS.ib, lang), cancel: t('capture-choice-cancel', lang),
  };
  const extra: Record<string, unknown> = { reply_markup: buildChoiceKeyboard(String(front.id), labels) };
  if (front.messageId !== null) extra.reply_parameters = { message_id: front.messageId, allow_sending_without_reply: true };
  return extra;
};
