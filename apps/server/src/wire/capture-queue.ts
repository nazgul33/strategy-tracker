import type { BotDeps } from '@st/telegram';
import { langOf, t } from '@st/telegram/i18n';
import type { LangSource } from '@st/telegram/i18n';

import { CHOICE_TTL_MS } from '../domain/capture-choice';
import type { CaptureChoiceRepo, ChoiceFront } from '../domain/capture-choice';
import { parseId } from '../http/params';
import { makeExpiryReporter } from './capture-expiry';
import type { Expired } from './capture-expiry';
import type { CaptureInflight } from './capture-inflight';
import { makeLane } from './capture-lane';
import type { Lane } from './capture-lane';
import type { CaptureEvent, RouteCapture } from './capture-route';
import { CHOICES, brief, isOlder, pinnedRunOf, questionExtra } from './capture-queue-parts';
import { makeReader } from './capture-queue-read';
import type { ReadDeps } from './capture-queue-read';
import { makeSweeper } from './capture-queue-sweep';

export interface QueueDeps {
  repos: { captureChoiceRepo: CaptureChoiceRepo };
  lang: LangSource;
  /** the chats a reminder about a parked question goes to */
  chatIds: string[];
  today(): string;
  now(): Date;
  send(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void>;
  route: RouteCapture;
  reply(chatId: string, event: CaptureEvent): Promise<void>;
  /** The reader lane the claimed rows are read on; the default is a real one (tests pass an inline lane, which the handler waits for). */
  lane?: Lane;
  /** The reads in flight: counted from their claim, so `route` must not count them again. */
  inflight?: CaptureInflight;
  /** The "typing" chat action sent while a read runs. */
  chatAction?: ReadDeps['chatAction'];
  /** The timer behind the repeated typing signal. */
  every?: ReadDeps['every'];
}

export type Requeued = { chatId: string; count: number }[];
// `claimed`: the ids of the pinned rows this call took in (their reads are queued on the lane).
type Advanced = { front: ChoiceFront | null; asked: boolean; claimed: number[] };

export function makeQueueHandlers(deps: QueueDeps): {
  onPhoto: BotDeps['onPhoto'];
  onChoice(chatId: string, cbData: string): Promise<void>;
  blocked(chatId: string): Promise<boolean>;
  reportExpired(expired: Expired): Promise<void>;
  reportRequeued(requeued: Requeued): Promise<void>;
  remindParked(): Promise<void>;
  askUnasked(): Promise<void>;
  requeueStranded(): Promise<void>;
  takeInPinnedFronts(): Promise<void>;
  laneIds(): Set<number>;
  settled(): Promise<void>;
} {
  const langSource = deps.lang;
  const repo = deps.repos.captureChoiceRepo;
  const lane = deps.lane ?? makeLane();
  const cutoff = () => new Date(deps.now().getTime() - CHOICE_TTL_MS);

  const reportExpired = makeExpiryReporter({ lang: langSource, send: (chatId, text) => deps.send(chatId, text) });

  // The claims whose read is not in the lane yet (or whose claim has not returned): a row in here is never stranded.
  const claiming = new Map<number, number>();
  function holding(id: number): () => void {
    claiming.set(id, (claiming.get(id) ?? 0) + 1);
    return () => {
      const n = (claiming.get(id) ?? 1) - 1;
      if (n <= 0) claiming.delete(id);
      else claiming.set(id, n);
    };
  }

  const { expire, requeueStranded, sweep } = makeSweeper({ repo, cutoff, reportExpired, live: (id) => claiming.has(id) || lane.ids().has(id) });

  // A reply about a failure must never be the thing that stops the work behind it.
  async function safeSend(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void> {
    try {
      await deps.send(chatId, text, extra);
    } catch (e) {
      console.error('[capture] reply to the owner failed:', brief(e));
    }
  }

  const { read } = makeReader({ repo, lang: langSource, route: deps.route, reply: deps.reply, safeSend, lane, inflight: deps.inflight, chatAction: deps.chatAction, every: deps.every });

  // One advance at a time per chat, so two photos arriving together cannot ask about the same row twice.
  const chains = new Map<string, Promise<unknown>>();
  function serial<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
    const run = (chains.get(chatId) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    chains.set(chatId, tail);
    void tail.then(() => { if (chains.get(chatId) === tail) chains.delete(chatId); });
    return run;
  }

  // A pinned row at the front is claimed without a question and its read is queued on the lane. Only the one that
  // moves the row from open claims it.
  async function takeInPinned(chatId: string, front: ChoiceFront & { pinnedRunId: number }, cut: Date): Promise<boolean> {
    const release = holding(front.id);
    try {
      const choice = await repo.get(front.id);
      if (!choice || !(await repo.answer(front.id, 'pinned', cut))) return false;
      await read(chatId, front.id, { pinnedRunId: front.pinnedRunId }, choice.image, choice.receivedOn);
      return true;
    } finally {
      release();
    }
  }

  // Sends the strategy question of the row and marks it asked. A question that cannot be sent stays un-asked.
  async function ask(chatId: string, front: ChoiceFront): Promise<boolean> {
    const here = langOf(langSource);
    try {
      await deps.send(chatId, t('capture-choice-question', here), questionExtra(front, here));
    } catch (e) {
      console.error('[capture] asking the strategy question failed:', brief(e));
      return false;
    }
    try {
      await repo.markAsked(front.id);
    } catch (e) {
      console.error('[capture] marking the strategy question as asked failed:', brief(e));
    }
    return true;
  }

  // Claims the pinned screenshots at the front of the chat's queue (each read is queued, none is waited for), then
  // asks about the oldest waiting un-pinned one unless a question is already open. Returns that oldest row (null
  // when there is none or it could not be read), whether the question was sent just now and the pinned rows taken in.
  // A question that cannot be sent stays un-asked and is tried again on the next photo or message, and each morning.
  // The loop of `advance` without the question: claims each pinned front row, ends on the first un-pinned one (or none).
  async function drainPinned(chatId: string, claimed: number[]): Promise<ChoiceFront | null> {
    let front: ChoiceFront | null = null;
    let tried = -1;
    for (;;) {
      const cut = cutoff();
      front = await repo.front(chatId, cut);
      if (front?.pinnedRunId == null) return front;
      if (await takeInPinned(chatId, { ...front, pinnedRunId: front.pinnedRunId }, cut)) claimed.push(front.id);
      else if (front.id === tried) return null;
      tried = front.id;
    }
  }

  function advance(chatId: string): Promise<Advanced> {
    return serial(chatId, async () => {
      let front: ChoiceFront | null = null;
      const claimed: number[] = [];
      try {
        front = await drainPinned(chatId, claimed);
      } catch (e) {
        console.error('[capture] reading the screenshot queue failed:', brief(e));
        return { front: null, asked: false, claimed };
      }
      if (!front || front.askedAt) return { front, asked: false, claimed };
      return { front, asked: await ask(chatId, front), claimed };
    });
  }

  // True when the chat has a screenshot parked: the owner has been told to choose first (by the question itself
  // when it had to be sent just now). True too when that very reply cannot be sent: the update is still held.
  // Never throws: a failure to read the queue must not stop the bot answering, and answers false.
  async function blocked(chatId: string): Promise<boolean> {
    try {
      await sweep();
      const { front, asked } = await advance(chatId);
      if (!front) return false;
      const here = langOf(langSource);
      if (!asked) await safeSend(chatId, t('capture-choice-first', here), questionExtra(front, here));
      return true;
    } catch (e) {
      console.error('[capture] blocking check failed:', brief(e));
      return false;
    }
  }

  // Every photo is parked first, so a server that stops mid-read leaves the row for the boot to take in again.
  const onPhoto: BotDeps['onPhoto'] = async (chatId, image, caption, messageId) => {
    const pinnedRunId = pinnedRunOf(caption);
    await sweep();
    let id: number;
    try {
      id = await repo.park({ chatId, messageId: messageId ?? null, pinnedRunId, image, receivedOn: deps.today() });
    } catch (e) {
      console.error('[capture] parking the screenshot failed:', brief(e));
      await safeSend(chatId, t('capture-choice-park-failed', langOf(langSource)));
      return;
    }
    // "Queued" is only true when an older row is still ahead of this photo.
    const { front, claimed } = await advance(chatId);
    if (front !== null && front.id !== id && !claimed.includes(id)) await safeSend(chatId, t('capture-queued', langOf(langSource)));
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
    // The 24-hour rule is the claim's: a row older than the cutoff is never claimed, so the sweep before it is only
    // housekeeping, and a sweep that fails costs the press nothing.
    const cut = cutoff();
    const expired = await expire();
    // A row stranded by an earlier press (its claim committed and then threw) is open again, so this press claims and reads it.
    await requeueStranded();
    const release = holding(id);
    try {
      try {
        choice = await repo.get(id);
        // Answered before it is carried out: of two presses only the one that moves the row from open gets past here.
        if (choice && pick) claimed = await repo.answer(id, pick.answer, cut);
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
        const here = langOf(langSource);
        await safeSend(chatId, t('capture-choice-read-failed', here), questionExtra(front?.id === id ? front : { id, messageId: null }, here));
        await advance(chatId);
        return;
      }
      // The read is queued right after the claim, so reads run in claim order; the expiry line is only a message.
      if (choice && pick && claimed && pick.strategy !== null) await read(chatId, id, { strategy: pick.strategy }, choice.image, choice.receivedOn);
    } finally {
      release();
    }
    await reportExpired(expired);
    if (!choice || !pick || (!claimed && choice.answer === null && isOlder(choice.createdAt, cut))) {
      await safeSend(chatId, t('capture-choice-expired', langOf(langSource)));
    } else if (!claimed) {
      await safeSend(chatId, t('capture-choice-answered', langOf(langSource)));
    } else if (pick.strategy === null) {
      await safeSend(chatId, t('capture-choice-cancelled', langOf(langSource)));
    }
    await advance(chatId);
  }

  // Boot, once the bot exists: each chat with photos taken back from a take-in that never finished is told, then its
  // queue moves on (the question is asked again, a pinned photo is queued to be read). A failure for one chat never
  // stops the next.
  async function reportRequeued(requeued: Requeued): Promise<void> {
    for (const { chatId, count } of requeued) {
      if (count <= 0) continue;
      await safeSend(chatId, t('capture-requeued', langOf(langSource), { n: count }));
      try {
        await advance(chatId);
      } catch (e) {
        console.error('[capture] asking about the re-queued screenshots failed:', brief(e));
      }
    }
  }

  // The morning job, when a VR run is held by a parked question: each chat with an open question is asked again (an un-asked one
  // is sent now, an asked one is repeated with its buttons). A failure for one chat never stops the next.
  async function remindParked(): Promise<void> {
    for (const chatId of deps.chatIds) await blocked(chatId);
  }

  // The morning job, whatever the VR runs hold: each chat whose front question was never asked (its send failed) gets it
  // now. It only asks: no sweep, and a pinned row is never claimed or read here. A failure for one chat never stops the next.
  async function askUnasked(): Promise<void> {
    for (const chatId of deps.chatIds) {
      try {
        await serial(chatId, async () => {
          const front = await repo.front(chatId, cutoff());
          if (front && front.pinnedRunId === null && !front.askedAt) await ask(chatId, front);
        });
      } catch (e) {
        console.error('[capture] asking the unasked strategy question failed:', brief(e));
      }
    }
  }

  // The morning job, before it waits for reads: each chat whose front row is pinned gets it claimed and its read queued on the lane
  // (never waited for), as `advance` does; no question is asked here. A failure for one chat never stops the next.
  async function takeInPinnedFronts(): Promise<void> {
    for (const chatId of deps.chatIds) {
      try {
        await serial(chatId, () => drainPinned(chatId, []));
      } catch (e) {
        console.error('[capture] taking in the pinned screenshots failed:', brief(e));
      }
    }
  }

  return { onPhoto, onChoice, blocked, reportExpired, reportRequeued, remindParked, askUnasked, requeueStranded, takeInPinnedFronts, laneIds: () => lane.ids(), settled: () => lane.settled() };
}
