import type { MsgKey } from '@st/telegram/i18n';
import type { CaptureStrategy } from './capture-route';

/** The text key of each strategy's name: the question's buttons, the no-run lines and the take-in failure lines. */
export const STRATEGY_LABEL_KEYS: Record<CaptureStrategy, MsgKey> = {
  mr: 'capture-choice-mr',
  vr: 'capture-choice-vr',
  ib: 'capture-choice-ib',
};
