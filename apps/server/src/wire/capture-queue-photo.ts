import type { BotDeps } from '@st/telegram';
import { langOf, t } from '@st/telegram/i18n';
import type { LangSource } from '@st/telegram/i18n';

import type { CaptureChoiceRepo, ChoiceFront, NewCaptureChoice } from '../domain/capture-choice';
import type { CaptureInflight } from './capture-inflight';
import type { Lane } from './capture-lane';
import type { PhotoMasker } from './capture-mask-call';
import { makeMasker } from './capture-queue-mask';
import { brief, pinnedRunOf } from './capture-queue-parts';

export interface PhotoDeps {
  repo: CaptureChoiceRepo;
  lang: LangSource;
  lane: Lane;
  inflight?: CaptureInflight;
  /** Masks a photo before it is parked; without it photos are parked as they are (tests of other things). */
  mask?: PhotoMasker;
  today(): string;
  sweep(): Promise<void>;
  safeSend(chatId: string, text: string): Promise<void>;
  whileTyping(chatId: string, fn: () => Promise<void>): Promise<void>;
  advance(chatId: string): Promise<{ front: ChoiceFront | null; claimed: number[] }>;
  /** Whether the vision URL and model have a value now. */
  visionReady(): Promise<boolean>;
  recordNotConfigured?: (image: { base64: string; mime: string }, pinnedRunId: number | null) => Promise<void>;
}

// A photo arrives: answered `vision-not-configured` when vision is not set up, else (masked first, on the chat's lane, when masking is on) parked,
// and the queue moves on.
export function makePhotoIntake(deps: PhotoDeps): {
  onPhoto: BotDeps['onPhoto'];
  /** Whether the chat has an un-pinned photo being masked (its question is still to come). */
  checking(chatId: string): boolean;
  /** The rows the lane holds; a photo still being masked has no row (the lane holds it by a negative number). */
  laneIds(): Set<number>;
  /** Every job queued so far has run and every queue move that followed a park has finished (with the reads it queued). */
  settled(): Promise<void>;
} {
  const { repo, lane } = deps;
  const text = (key: Parameters<typeof t>[0]): string => t(key, langOf(deps.lang));

  // Sweeps the expired rows, then parks the photo; a photo that cannot be parked is answered and answers null.
  async function park(row: NewCaptureChoice): Promise<number | null> {
    await deps.sweep();
    try {
      return await repo.park(row);
    } catch (e) {
      console.error('[capture] parking the screenshot failed:', brief(e));
      await deps.safeSend(row.chatId, text('capture-choice-park-failed'));
      return null;
    }
  }

  // After a park the queue moves on. "Queued" is only true when an older row is still ahead of this photo.
  async function followPark(chatId: string, id: number): Promise<void> {
    const { front, claimed } = await deps.advance(chatId);
    if (front !== null && front.id !== id && !claimed.includes(id)) await deps.safeSend(chatId, text('capture-queued'));
  }

  const masker = deps.mask && makeMasker({ lang: deps.lang, lane, inflight: deps.inflight, mask: deps.mask, park, safeSend: deps.safeSend, whileTyping: deps.whileTyping, follow: followPark });

  // Once vision is set up, every photo is parked first, so a server that stops mid-read leaves the row for the boot to take in again.
  // With masking on, the photo is masked on the chat's lane first and parked masked; the handler returns without waiting for it.
  const onPhoto: BotDeps['onPhoto'] = async (chatId, image, caption, messageId) => {
    const pinnedRunId = pinnedRunOf(caption);
    if (!(await deps.visionReady())) {
      try {
        await deps.recordNotConfigured?.(image, pinnedRunId);
      } catch (e) {
        console.error('[capture] recording the vision call failed:', brief(e));
      }
      await deps.safeSend(chatId, text('vision-not-configured'));
      return;
    }
    if (masker) {
      await masker.submit(chatId, image, pinnedRunId, messageId ?? null, deps.today());
      return;
    }
    const id = await park({ chatId, messageId: messageId ?? null, pinnedRunId, image, receivedOn: deps.today() });
    if (id !== null) await followPark(chatId, id);
  };

  return {
    onPhoto,
    checking: (chatId) => masker?.checking(chatId) ?? false,
    laneIds: () => new Set([...lane.ids()].filter((id) => id > 0)),
    async settled() {
      await lane.settled();
      if (masker) {
        await masker.settled();
        await lane.settled();
      }
    },
  };
}
