import type { BotDeps } from '@st/telegram';
import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';

import { CHOICE_TTL_MS } from '../domain/capture-choice';
import type { CaptureChoiceRepo, ChoiceAnswer, ChoiceFront } from '../domain/capture-choice';
import { parseId } from '../http/params';
import { makeExpiryReporter } from './capture-expiry';
import type { Expired } from './capture-expiry';
import type { CaptureEvent, CaptureStrategy, RouteCapture, RouteCaptureRequest } from './capture-route';
import { STRATEGY_LABEL_KEYS } from './strategy-labels';

export interface QueueDeps {
  repos: { captureChoiceRepo: CaptureChoiceRepo };
  lang: Lang;
  today(): string;
  now(): Date;
  send(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void>;
  route: RouteCapture;
  reply(chatId: string, event: CaptureEvent): Promise<void>;
}

// The one table from a button's letter to the answer stored and the strategy taken in (none for Cancel).
// The legacy letter `b` is not in it: it is answered "expired".
const CHOICES: ReadonlyMap<string, { answer: ChoiceAnswer; strategy: CaptureStrategy | null }> = new Map([
  ['m', { answer: 'mr', strategy: 'mr' }],
  ['v', { answer: 'vr', strategy: 'vr' }],
  ['i', { answer: 'ib', strategy: 'ib' }],
  ['x', { answer: 'cancel', strategy: null }],
]);

// A driver error can echo the SQL parameters, which here means the screenshot: log a short cut, never the object.
const brief = (e: unknown): string => String(e).slice(0, 300);

type Target = { strategy: CaptureStrategy } | { pinnedRunId: number };
export type Requeued = { chatId: string; count: number }[];
type Advanced = { front: ChoiceFront | null; asked: boolean };

export function makeQueueHandlers(deps: QueueDeps): {
  onPhoto: BotDeps['onPhoto'];
  onChoice(chatId: string, cbData: string): Promise<void>;
  blocked(chatId: string): Promise<boolean>;
  reportExpired(expired: Expired): Promise<void>;
  reportRequeued(requeued: Requeued): Promise<void>;
} {
  const { lang } = deps;
  const repo = deps.repos.captureChoiceRepo;
  const cutoff = () => new Date(deps.now().getTime() - CHOICE_TTL_MS);

  const reportExpired = makeExpiryReporter({ lang, send: (chatId, text) => deps.send(chatId, text) });

  // Deletes the expired rows and tells each chat how many of its screenshots went unanswered. A sweep that fails
  // is logged and the handler goes on.
  async function sweep(): Promise<void> {
    let expired: Expired = [];
    try {
      expired = await repo.deleteOlderThan(cutoff());
    } catch (e) {
      console.error('[capture] expired screenshot sweep failed:', brief(e));
    }
    await reportExpired(expired);
  }

  // A reply about a failure must never be the thing that stops the work behind it.
  async function safeSend(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void> {
    try {
      await deps.send(chatId, text, extra);
    } catch (e) {
      console.error('[capture] reply to the owner failed:', brief(e));
    }
  }

  // One advance at a time per chat, so two photos arriving together cannot ask about the same row twice.
  const chains = new Map<string, Promise<unknown>>();
  function serial<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
    const run = (chains.get(chatId) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    chains.set(chatId, tail);
    void tail.then(() => { if (chains.get(chatId) === tail) chains.delete(chatId); });
    return run;
  }

  // Routes a waiting screenshot, for a strategy the owner chose or for the run its caption named. Taking in and
  // replying fail separately and each failure is reported, never thrown. A failed take-in asks for the screenshot
  // again; a failed reply must not, because the rows exist and sending again would only answer "duplicate".
  // `id` is the parked row, or null for a pinned photo taken in at once (never parked). `receivedOn` is omitted
  // for that photo, which is routed with today's date.
  async function carryOut(chatId: string, id: number | null, target: Target, image: { base64: string; mime: string }, receivedOn?: string): Promise<void> {
    const label = 'strategy' in target
      ? t(STRATEGY_LABEL_KEYS[target.strategy], lang)
      : t('capture-run-label', lang, { id: target.pinnedRunId });
    const [replyLog, takeInLog] = 'strategy' in target
      ? ['[capture] replying to the strategy answer failed:', '[capture] answering the strategy question failed:']
      : ['[capture] replying for a pinned screenshot failed:', '[capture] taking in a pinned screenshot failed:'];
    const request: RouteCaptureRequest = 'strategy' in target
      ? { image, pinnedRunId: null, strategy: target.strategy, receivedOn }
      : { image, pinnedRunId: target.pinnedRunId, receivedOn };
    let replyFailed = false;
    try {
      await deps.route(request, async (event) => {
        try {
          await deps.reply(chatId, event);
        } catch (e) {
          replyFailed = true;
          console.error(replyLog, { id, ...target }, brief(e));
        }
      });
    } catch (e) {
      console.error(takeInLog, { id, ...target }, brief(e));
      await safeSend(chatId, t('capture-choice-failed', lang, { strategy: label }));
      await finish(id);
      return;
    }
    // The row keeps its screenshot until here: a server that stops mid take-in leaves it for the boot to ask about again.
    await finish(id);
    if (replyFailed) await safeSend(chatId, t('capture-choice-reply-failed', lang, { strategy: label }));
  }

  // A failure to empty the image only leaves a row the next boot asks about again, and a duplicate is safe.
  async function finish(id: number | null): Promise<void> {
    if (id === null) return;
    try {
      await repo.finish(id);
    } catch (e) {
      console.error('[capture] emptying a taken-in screenshot failed:', { id }, brief(e));
    }
  }

  // A pinned row at the front is taken in without a question. Only the one that moves the row from open takes it in.
  async function takeInPinned(chatId: string, front: ChoiceFront & { pinnedRunId: number }): Promise<void> {
    const choice = await repo.get(front.id);
    if (!choice || !(await repo.answer(front.id, 'pinned'))) return;
    await carryOut(chatId, front.id, { pinnedRunId: front.pinnedRunId }, choice.image, choice.receivedOn);
  }

  const questionExtra = (front: Pick<ChoiceFront, 'id' | 'messageId'>): Record<string, unknown> => {
    const labels = {
      mr: t(STRATEGY_LABEL_KEYS.mr, lang), vr: t(STRATEGY_LABEL_KEYS.vr, lang), ib: t(STRATEGY_LABEL_KEYS.ib, lang), cancel: t('capture-choice-cancel', lang),
    };
    const extra: Record<string, unknown> = { reply_markup: buildChoiceKeyboard(String(front.id), labels) };
    if (front.messageId !== null) extra.reply_parameters = { message_id: front.messageId, allow_sending_without_reply: true };
    return extra;
  };

  // Takes in the pinned screenshots at the front of the chat's queue, then asks about the oldest waiting
  // un-pinned one unless a question is already open. Returns that oldest row (null when there is none or it could
  // not be read) and whether the question was sent just now.
  // A question that cannot be sent stays un-asked and is tried again on the next photo or message.
  function advance(chatId: string): Promise<Advanced> {
    return serial(chatId, async () => {
      let front: ChoiceFront | null = null;
      try {
        for (;;) {
          front = await repo.front(chatId, cutoff());
          if (front?.pinnedRunId == null) break;
          await takeInPinned(chatId, { ...front, pinnedRunId: front.pinnedRunId });
        }
      } catch (e) {
        console.error('[capture] reading the screenshot queue failed:', brief(e));
        return { front: null, asked: false };
      }
      if (!front || front.askedAt) return { front, asked: false };
      try {
        await deps.send(chatId, t('capture-choice-question', lang), questionExtra(front));
      } catch (e) {
        console.error('[capture] asking the strategy question failed:', brief(e));
        return { front, asked: false };
      }
      try {
        await repo.markAsked(front.id);
      } catch (e) {
        console.error('[capture] marking the strategy question as asked failed:', brief(e));
      }
      return { front, asked: true };
    });
  }

  // True when the chat has a screenshot parked: the owner has been told to choose first (by the question itself
  // when it had to be sent just now). Never throws: a failure here must not stop the bot answering.
  async function blocked(chatId: string): Promise<boolean> {
    try {
      await sweep();
      const { front, asked } = await advance(chatId);
      if (!front) return false;
      if (!asked) await deps.send(chatId, t('capture-choice-first', lang), questionExtra(front));
      return true;
    } catch (e) {
      console.error('[capture] blocking check failed:', brief(e));
      return false;
    }
  }

  // The run id must be the caption's FIRST token: `7`, `#7` or `/capture 7`.
  // Anything else (e.g. a "NVDA 12/25" note) is an un-pinned photo.
  const pinnedRunOf = (caption?: string): number | null => {
    const m = /^(?:\/capture\s+)?#?(\d+)(?:\s|$)/.exec(caption?.trim() ?? '');
    return m ? Number(m[1]) : null;
  };

  // A failed read counts as nothing parked: a pinned photo then goes in at once, as it did before the queue.
  async function hasParked(chatId: string): Promise<boolean> {
    try {
      return (await repo.front(chatId, cutoff())) !== null;
    } catch (e) {
      console.error('[capture] reading the screenshot queue failed:', brief(e));
      return false;
    }
  }

  const onPhoto: BotDeps['onPhoto'] = async (chatId, image, caption, messageId) => {
    const pinnedRunId = pinnedRunOf(caption);
    await sweep();
    if (pinnedRunId !== null && !(await hasParked(chatId))) {
      await carryOut(chatId, null, { pinnedRunId }, image);
      return;
    }
    let id: number;
    try {
      id = await repo.park({ chatId, messageId: messageId ?? null, pinnedRunId, image, receivedOn: deps.today() });
    } catch (e) {
      console.error('[capture] parking the screenshot failed:', brief(e));
      await safeSend(chatId, t('capture-choice-park-failed', lang));
      return;
    }
    // "Queued" is only true when an older row is still ahead of this photo.
    const { front } = await advance(chatId);
    if (front !== null && front.id !== id) await safeSend(chatId, t('capture-queued', lang));
  };

  async function onChoice(chatId: string, cbData: string): Promise<void> {
    const m = /^cs:(\d+):([^:]+)$/.exec(cbData);
    const id = m ? parseId(m[1]!) : null;
    if (!m || id === null) return;
    const letter = m[2]!;
    const pick = CHOICES.get(letter);
    // Such a press loses its buttons without a reply. No keyboard the app sends carries such a letter, and the
    // owner's next message brings the question back.
    if (!pick && letter !== 'b') return;

    // The parked chatId is deliberately not compared with the pressing chat: Telegram delivers a button press only
    // from the chat that holds the bot's message, and the bot's allowed-chat check has already run.
    let choice: Awaited<ReturnType<typeof repo.get>>;
    let claimed = false;
    let expired: Expired = [];
    try {
      // Expired rows are deleted before the read, so "older than 24 hours" is decided by the database alone:
      // a sweep that fails leaves nothing claimed.
      expired = await repo.deleteOlderThan(cutoff());
      choice = await repo.get(id);
      // Answered before it is carried out: of two presses only the one that moves the row from open gets past here.
      if (choice && pick) claimed = await repo.answer(id, pick.answer);
    } catch (e) {
      console.error('[capture] reading the strategy question failed:', { id }, brief(e));
      await reportExpired(expired);
      // The bot took the buttons off the pressed message, so the reply brings them back, built from the pressed id:
      // when the queue cannot be read either, or its front is another row, there is no photo message to reply to.
      let front: ChoiceFront | null = null;
      try {
        front = await repo.front(chatId, cutoff());
      } catch (frontError) {
        console.error('[capture] reading the screenshot queue failed:', brief(frontError));
      }
      await safeSend(chatId, t('capture-choice-read-failed', lang), questionExtra(front?.id === id ? front : { id, messageId: null }));
      await advance(chatId);
      return;
    }
    await reportExpired(expired);
    if (!choice || !pick) {
      await safeSend(chatId, t('capture-choice-expired', lang));
    } else if (!claimed) {
      await safeSend(chatId, t('capture-choice-answered', lang));
    } else if (pick.strategy === null) {
      await safeSend(chatId, t('capture-choice-cancelled', lang));
    } else {
      await carryOut(chatId, id, { strategy: pick.strategy }, choice.image, choice.receivedOn);
    }
    await advance(chatId);
  }

  // Boot, once the bot exists: each chat with photos taken back from a take-in that never finished is told, then its
  // queue moves on (the question is asked again). A failure for one chat never stops the next.
  async function reportRequeued(requeued: Requeued): Promise<void> {
    for (const { chatId, count } of requeued) {
      if (count <= 0) continue;
      await safeSend(chatId, t('capture-requeued', lang, { n: count }));
      try {
        await advance(chatId);
      } catch (e) {
        console.error('[capture] asking about the re-queued screenshots failed:', brief(e));
      }
    }
  }

  return { onPhoto, onChoice, blocked, reportExpired, reportRequeued };
}
