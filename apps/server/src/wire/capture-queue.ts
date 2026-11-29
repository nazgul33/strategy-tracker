import type { BotDeps } from '@st/telegram';
import { buildChoiceKeyboard } from '@st/telegram';
import { t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';

import { CHOICE_TTL_MS } from '../domain/capture-choice';
import type { CaptureChoiceRepo, ChoiceAnswer } from '../domain/capture-choice';
import { parseId } from '../http/params';
import type { CaptureEvent, CaptureStrategy, RouteCapture } from './capture-route';

export interface QueueDeps {
  repos: { captureChoiceRepo: CaptureChoiceRepo };
  lang: Lang;
  today(): string;
  now(): Date;
  send(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void>;
  route: RouteCapture;
  reply(chatId: string, event: CaptureEvent): Promise<void>;
}

const ANSWERS: Record<string, ChoiceAnswer> = { m: 'mr', v: 'vr', x: 'cancel' };

// A driver error can echo the SQL parameters, which here means the screenshot: log a short cut, never the object.
const brief = (e: unknown): string => String(e).slice(0, 300);

export function makeQueueHandlers(deps: QueueDeps): { onPhoto: BotDeps['onPhoto']; onChoice(chatId: string, cbData: string): Promise<void> } {
  const { lang } = deps;
  const repo = deps.repos.captureChoiceRepo;
  const cutoff = () => new Date(deps.now().getTime() - CHOICE_TTL_MS);

  // The count of unanswered rows per chat is for Task 9; here the sweep only frees the table.
  async function sweep(): Promise<void> {
    try {
      await repo.deleteOlderThan(cutoff());
    } catch (e) {
      console.error('[capture] expired screenshot sweep failed:', brief(e));
    }
  }

  // A reply about a failure must never be the thing that stops the work behind it.
  async function safeSend(chatId: string, text: string): Promise<void> {
    try {
      await deps.send(chatId, text);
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

  // Asks about the chat's oldest waiting screenshot unless a question is already open.
  // Returns the id of that oldest row, or null when there is none or it could not be read.
  // A question that cannot be sent stays un-asked and is tried again on the next photo or press.
  function advance(chatId: string): Promise<number | null> {
    return serial(chatId, async () => {
      let frontId: number | null = null;
      try {
        const front = await repo.front(chatId, cutoff());
        if (!front) return null;
        frontId = front.id;
        if (front.askedAt) return frontId;
        const labels = { mr: t('capture-choice-mr', lang), vr: t('capture-choice-vr', lang), cancel: t('capture-choice-cancel', lang) };
        const extra: Record<string, unknown> = { reply_markup: buildChoiceKeyboard(String(front.id), labels) };
        if (front.messageId !== null) extra.reply_parameters = { message_id: front.messageId, allow_sending_without_reply: true };
        await deps.send(chatId, t('capture-choice-question', lang), extra);
        await repo.markAsked(front.id);
        return frontId;
      } catch (e) {
        console.error('[capture] asking the strategy question failed:', brief(e));
        return frontId;
      }
    });
  }

  const onPhoto: BotDeps['onPhoto'] = async (chatId, image, caption, messageId) => {
    // the run id must be the caption's FIRST token: `7`, `#7` or `/capture 7`.
    // anything else (e.g. a "NVDA 12/25" note) is an un-pinned photo.
    const m = /^(?:\/capture\s+)?#?(\d+)(?:\s|$)/.exec(caption?.trim() ?? '');
    if (m) {
      await deps.route({ image, pinnedRunId: Number(m[1]) }, (event) => deps.reply(chatId, event));
      return;
    }
    await sweep();
    let id: number;
    try {
      id = await repo.park({ chatId, messageId: messageId ?? null, pinnedRunId: null, image, receivedOn: deps.today() });
    } catch (e) {
      console.error('[capture] parking the screenshot failed:', brief(e));
      await safeSend(chatId, t('capture-choice-park-failed', lang));
      return;
    }
    // "Queued" is only true when an older row is still ahead of this photo.
    const frontId = await advance(chatId);
    if (frontId !== null && frontId !== id) await safeSend(chatId, t('capture-queued', lang));
  };

  // Routes the screenshot for one strategy. Taking in and replying fail separately and each failure is reported,
  // never thrown. A failed take-in asks for the screenshot again; a failed reply must not, because the rows exist
  // and sending again would only answer "duplicate".
  async function carryOut(chatId: string, id: number, strategy: CaptureStrategy, image: { base64: string; mime: string }, receivedOn: string): Promise<void> {
    const label = t(strategy === 'mr' ? 'capture-choice-mr' : 'capture-choice-vr', lang);
    let replyFailed = false;
    try {
      await deps.route({ image, pinnedRunId: null, strategy, receivedOn }, async (event) => {
        try {
          await deps.reply(chatId, event);
        } catch (e) {
          replyFailed = true;
          console.error('[capture] replying to the strategy answer failed:', { id, strategy }, brief(e));
        }
      });
    } catch (e) {
      console.error('[capture] answering the strategy question failed:', { id, strategy }, brief(e));
      await safeSend(chatId, t('capture-choice-failed', lang, { strategy: label }));
      return;
    }
    if (replyFailed) await safeSend(chatId, t('capture-choice-reply-failed', lang, { strategy: label }));
  }

  async function onChoice(chatId: string, cbData: string): Promise<void> {
    const m = /^cs:(\d+):([mvxb])$/.exec(cbData);
    const id = m ? parseId(m[1]!) : null;
    if (!m || id === null) return;
    const letter = m[2]!;

    // The parked chatId is deliberately not compared with the pressing chat: Telegram delivers a button press only
    // from the chat that holds the bot's message, and the bot's allowed-chat check has already run.
    let choice: Awaited<ReturnType<typeof repo.get>>;
    let claimed = false;
    try {
      // Expired rows are deleted before the read, so "older than 24 hours" is decided by the database alone:
      // a sweep that fails leaves nothing claimed.
      await repo.deleteOlderThan(cutoff());
      choice = await repo.get(id);
      // Answered before it is carried out: of two presses only the one that moves the row from open gets past here.
      if (choice && letter !== 'b') claimed = await repo.answer(id, ANSWERS[letter]!);
    } catch (e) {
      console.error('[capture] reading the strategy question failed:', { id }, brief(e));
      await safeSend(chatId, t('capture-choice-read-failed', lang));
      await advance(chatId);
      return;
    }
    if (!choice || letter === 'b') {
      await safeSend(chatId, t('capture-choice-expired', lang));
    } else if (!claimed) {
      await safeSend(chatId, t('capture-choice-answered', lang));
    } else if (letter === 'x') {
      await safeSend(chatId, t('capture-choice-cancelled', lang));
    } else {
      await carryOut(chatId, id, letter === 'm' ? 'mr' : 'vr', choice.image, choice.receivedOn);
    }
    await advance(chatId);
  }

  return { onPhoto, onChoice };
}
