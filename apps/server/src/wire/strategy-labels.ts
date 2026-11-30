import type { CaptureStrategy } from './capture-route';

/** The text key of each strategy's name: the question's buttons, the no-run lines and the take-in failure lines. */
export const STRATEGY_LABEL_KEYS: Record<CaptureStrategy, string> = {
  mr: 'capture-choice-mr',
  vr: 'capture-choice-vr',
  ib: 'capture-choice-ib',
};
