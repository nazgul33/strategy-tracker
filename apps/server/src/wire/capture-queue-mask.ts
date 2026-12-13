import { langOf, t } from '@st/telegram/i18n';
import type { LangSource } from '@st/telegram/i18n';

import type { NewCaptureChoice } from '../domain/capture-choice';
import { sha256 } from '../domain/hash';
import type { CaptureInflight } from './capture-inflight';
import type { Lane } from './capture-lane';
import type { Img, MaskedImage } from './capture-mask';
import type { PhotoMasker } from './capture-mask-call';
import { brief } from './capture-queue-parts';

export interface MaskerDeps {
  lang: LangSource;
  lane: Lane;
  /** A photo counts in it from its arrival to its park, so the morning wait and the shutdown wait see it. */
  inflight?: CaptureInflight;
  mask: PhotoMasker;
  /** Sweeps the expired rows and parks the row; answers its id, or null when it could not be parked (the owner was told). */
  park(row: NewCaptureChoice): Promise<number | null>;
  safeSend(chatId: string, text: string): Promise<void>;
  /** The typing signal while the mask call runs. */
  whileTyping(chatId: string, fn: () => Promise<void>): Promise<void>;
  /** What follows a park: the queue moves on (the question, the pinned read, the "queued" line). It runs off the lane, never inside a job. */
  follow(chatId: string, id: number): Promise<void>;
}

// A Telegram photo is masked on the chat's lane before it is parked: the lane keeps arrival order and the update loop never waits
// for the vision call. The photo is held in memory meanwhile and counted in `captureInflight`. The mask job parks the masked
// bytes; the queue goes on after the job (off the lane: `advance` queues reads on it, and a job must not wait on its successor).
export function makeMasker(deps: MaskerDeps): {
  submit(chatId: string, image: Img, pinnedRunId: number | null, messageId: number | null, receivedOn: string): Promise<void>;
  /** Whether the chat has an un-pinned photo whose mask job has not parked it yet: the question about it is still to come, so the chat's other updates are held. */
  checking(chatId: string): boolean;
  settled(): Promise<void>;
} {
  // The lane holds a job by a row id; a photo has no row yet, so it holds a negative number no row can have.
  let seq = 0;
  const follows = new Set<Promise<void>>();
  const unparked = new Map<string, number>();

  async function maskAndPark(
    chatId: string, image: Img, pinnedRunId: number | null, messageId: number | null, receivedOn: string, onVision: ((limitMs: number) => void) | undefined,
  ): Promise<number | null> {
    // The hash of the photo as it arrived: the mask call, the parked row, the read and the capture all carry it.
    const imageHash = await sha256(new TextEncoder().encode(image.base64));
    let masked: MaskedImage;
    try {
      masked = await deps.mask(image, { runId: pinnedRunId, imageHash, onVision });
    } catch (e) {
      console.error('[capture] masking a photo failed:', brief(e));
      masked = { ok: false, detail: 'mask call threw' };
    }
    if (!masked.ok) {
      // A vision setup cleared while the photo waited for its turn is the same answer as at arrival.
      await deps.safeSend(chatId, t(masked.notConfigured ? 'vision-not-configured' : 'capture-not-checked', langOf(deps.lang)));
      return null;
    }
    return deps.park({ chatId, messageId, pinnedRunId, image: masked.image, receivedOn, masked: masked.masked, imageHash });
  }

  function submit(chatId: string, image: Img, pinnedRunId: number | null, messageId: number | null, receivedOn: string): Promise<void> {
    const end = deps.inflight?.begin();
    if (pinnedRunId === null) unparked.set(chatId, (unparked.get(chatId) ?? 0) + 1);
    let parked!: (id: number | null) => void;
    const parkedId = new Promise<number | null>((resolve) => { parked = resolve; });
    const job = async (): Promise<void> => {
      let id: number | null = null;
      try {
        await deps.whileTyping(chatId, async () => { id = await maskAndPark(chatId, image, pinnedRunId, messageId, receivedOn, end?.setLimit); });
      } catch (e) {
        console.error('[capture] a photo could not be masked and parked:', brief(e));
      } finally {
        end?.();
        if (pinnedRunId === null) {
          const left = (unparked.get(chatId) ?? 1) - 1;
          if (left <= 0) unparked.delete(chatId);
          else unparked.set(chatId, left);
        }
        parked(id);
      }
    };
    const follow: Promise<void> = parkedId
      .then(async (id) => { if (id !== null) await deps.follow(chatId, id); })
      .catch((e) => console.error('[capture] moving the queue on after a photo failed:', brief(e)))
      .finally(() => { follows.delete(follow); });
    follows.add(follow);
    return deps.lane.enqueue(chatId, --seq, job).then(() => (deps.lane.inline ? follow : undefined));
  }

  return {
    submit,
    checking: (chatId) => unparked.has(chatId),
    async settled() {
      while (follows.size > 0) await Promise.all([...follows]);
    },
  };
}
