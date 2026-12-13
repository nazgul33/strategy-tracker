import { langOf, t } from '@st/telegram/i18n';
import type { LangSource } from '@st/telegram/i18n';

import type { CaptureChoiceRepo, ChoiceFront } from '../domain/capture-choice';
import { brief } from './capture-queue-parts';

export type Requeued = { chatId: string; count: number }[];

export interface MorningDeps {
  repo: CaptureChoiceRepo;
  lang: LangSource;
  /** the chats a reminder about a parked question goes to */
  chatIds: string[];
  cutoff(): Date;
  serial<T>(chatId: string, fn: () => Promise<T>): Promise<T>;
  ask(chatId: string, front: ChoiceFront): Promise<boolean>;
  drainPinned(chatId: string, claimed: number[]): Promise<ChoiceFront | null>;
  advance(chatId: string): Promise<unknown>;
  blocked(chatId: string): Promise<boolean>;
  safeSend(chatId: string, text: string): Promise<void>;
}

// The steps the boot and the morning job take over the queue; each is a loop over the chats that never lets one chat's failure stop the next.
export function makeMorning(deps: MorningDeps): {
  reportRequeued(requeued: Requeued): Promise<void>;
  remindParked(): Promise<void>;
  askUnasked(): Promise<void>;
  takeInPinnedFronts(): Promise<void>;
} {
  const { repo, serial, ask, drainPinned, advance, blocked, safeSend } = deps;

  // Boot, once the bot exists: each chat with photos taken back from a take-in that never finished is told, then its
  // queue moves on (the question is asked again, a pinned photo is queued to be read). A failure for one chat never
  // stops the next.
  async function reportRequeued(requeued: Requeued): Promise<void> {
    for (const { chatId, count } of requeued) {
      if (count <= 0) continue;
      await safeSend(chatId, t('capture-requeued', langOf(deps.lang), { n: count }));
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
          const front = await repo.front(chatId, deps.cutoff());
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

  return { reportRequeued, remindParked, askUnasked, takeInPinnedFronts };
}
