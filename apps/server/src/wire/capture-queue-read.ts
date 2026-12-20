import { langOf, t } from '@st/telegram/i18n';
import type { LangSource } from '@st/telegram/i18n';

import type { CaptureChoiceRepo, CaptureChoiceRow } from '../domain/capture-choice';
import type { CaptureInflight } from './capture-inflight';
import type { Lane } from './capture-lane';
import type { CaptureEvent, CaptureStrategy, RouteCapture, RouteCaptureRequest } from './capture-route';
import { brief, replyTo, storedRows } from './capture-queue-parts';
import { STRATEGY_LABEL_KEYS } from './strategy-labels';

export const TYPING_EVERY_MS = 4000;

export type Target = { strategy: CaptureStrategy } | { pinnedRunId: number };
export type Arrived = { masked: boolean | null; imageHash: string | null; messageId: number | null };

export const arrivedOf = (row: Pick<CaptureChoiceRow, 'masked' | 'imageHash' | 'messageId'>): Arrived =>
  ({ masked: row.masked ?? null, imageHash: row.imageHash ?? null, messageId: row.messageId });

export interface ReadDeps {
  repo: CaptureChoiceRepo;
  lang: LangSource;
  route: RouteCapture;
  reply(chatId: string, event: CaptureEvent, extra?: Record<string, unknown>): Promise<void>;
  safeSend(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void>;
  lane: Lane;
  /** A read counts in it from its claim (the queueing) to the end of its take-in, so the morning wait sees a read that waits in the lane. */
  inflight?: CaptureInflight;
  /** The "typing" chat action; a failure is logged and never stops the read. */
  chatAction?(chatId: string, action: 'typing'): Promise<void>;
  /** Runs `fn` every `ms` until the returned function is called; the default is `setInterval`. */
  every?(fn: () => void, ms: number): () => void;
}

const everyWithTimer = (fn: () => void, ms: number): (() => void) => {
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
};

// The reads of the claimed rows: each is queued on the chat's lane and runs there, one at a time.
export function makeReader(deps: ReadDeps): {
  /** `arrived`: the parked row's notes from its arrival: whether a band was applied (`null`: parked unchecked) and the hash of the photo as it arrived (`null`: not kept), and the photo's message id (`null`: not known), which the replies are threaded to. */
  read(chatId: string, id: number, target: Target, image: { base64: string; mime: string }, receivedOn: string, arrived: Arrived): Promise<void>;
  whileTyping(chatId: string, fn: () => Promise<void>): Promise<void>;
} {
  const { repo, lane } = deps;
  const every = deps.every ?? everyWithTimer;

  // A failure of the typing signal is only logged: it never stops the read it signals.
  function typing(chatId: string): void {
    void (async () => {
      try {
        await deps.chatAction?.(chatId, 'typing');
      } catch (e) {
        console.error('[capture] the typing signal failed:', brief(e));
      }
    })();
  }

  // Sent at once, then every 4 s, until the read ends (the timer is cleared in a `finally`).
  async function whileTyping(chatId: string, fn: () => Promise<void>): Promise<void> {
    if (!deps.chatAction) return fn();
    typing(chatId);
    const stop = every(() => typing(chatId), TYPING_EVERY_MS);
    try {
      await fn();
    } finally {
      stop();
    }
  }

  // Routes a claimed screenshot, for a strategy the owner chose or for the run its caption named. Taking in and
  // replying fail separately and each failure is reported, never thrown. A failed take-in asks for the screenshot
  // again; a failed reply must not, because the rows exist and sending again would only answer "duplicate".
  async function carryOut(chatId: string, id: number, target: Target, image: { base64: string; mime: string }, receivedOn: string, arrived: Arrived, onVision?: (limitMs: number) => void): Promise<void> {
    const lang = langOf(deps.lang);
    const label = 'strategy' in target
      ? t(STRATEGY_LABEL_KEYS[target.strategy], lang)
      : t('capture-run-label', lang, { id: target.pinnedRunId });
    const [replyLog, takeInLog] = 'strategy' in target
      ? ['[capture] replying to the strategy answer failed:', '[capture] answering the strategy question failed:']
      : ['[capture] replying for a pinned screenshot failed:', '[capture] taking in a pinned screenshot failed:'];
    const notes = { ...(arrived.masked === null ? {} : { arrivedMasked: arrived.masked }), ...(arrived.imageHash === null ? {} : { imageHash: arrived.imageHash }) };
    const thread = replyTo(arrived.messageId);
    const request: RouteCaptureRequest = 'strategy' in target
      ? { image, pinnedRunId: null, strategy: target.strategy, receivedOn, onVision, ...notes }
      : { image, pinnedRunId: target.pinnedRunId, receivedOn, onVision, ...notes };
    let replyFailed = false;
    let stored = false;
    try {
      try {
        await deps.route(request, async (event) => {
          stored ||= storedRows(event);
          try {
            await deps.reply(chatId, event, thread);
          } catch (e) {
            replyFailed = true;
            console.error(replyLog, { id, ...target }, brief(e));
          }
        });
      } catch (e) {
        console.error(takeInLog, { id, ...target }, brief(e));
        await deps.safeSend(chatId, t('capture-choice-failed', lang, { strategy: label }), thread);
        return;
      }
      if (replyFailed) await deps.safeSend(chatId, t(stored ? 'capture-choice-reply-failed' : 'capture-choice-reply-failed-none', lang, { strategy: label }), thread);
    } finally {
      // The row keeps its screenshot until here: a server that stops mid take-in leaves it for the boot to ask about again.
      await finish(id);
    }
  }

  // A failure to empty the image only leaves a row the next boot asks about again, and a duplicate is safe.
  async function finish(id: number): Promise<void> {
    try {
      await repo.finish(id);
    } catch (e) {
      console.error('[capture] emptying a taken-in screenshot failed:', { id }, brief(e));
    }
  }

  // The count begins here, at the claim, and ends in the job's `finally`: whether the take-in worked, failed or threw.
  async function read(chatId: string, id: number, target: Target, image: { base64: string; mime: string }, receivedOn: string, arrived: Arrived): Promise<void> {
    const end = deps.inflight?.begin();
    try {
      await lane.enqueue(chatId, id, async () => {
        try {
          await whileTyping(chatId, () => carryOut(chatId, id, target, image, receivedOn, arrived, end?.setLimit));
        } finally {
          end?.();
        }
      });
    } catch (e) {
      end?.();
      throw e;
    }
  }

  return { read, whileTyping };
}
