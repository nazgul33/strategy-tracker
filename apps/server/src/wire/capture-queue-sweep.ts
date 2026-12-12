import type { CaptureChoiceRepo } from '../domain/capture-choice';
import type { Expired } from './capture-expiry';
import { brief } from './capture-queue-parts';

export interface SweepDeps {
  repo: CaptureChoiceRepo;
  cutoff(): Date;
  reportExpired(expired: Expired): Promise<void>;
  /** True while the row's read is queued or starting in this process, so its claim is not stranded. */
  live(id: number): boolean;
}

// The sweeps of the parked rows. Neither throws: a failing sweep is logged and the handler that ran it goes on.
export function makeSweeper(deps: SweepDeps): { expire(): Promise<Expired>; requeueStranded(): Promise<void>; sweep(): Promise<void> } {
  const { repo } = deps;

  // Deletes the rows older than 24 hours and returns, per chat, how many of them were never answered. A press does not
  // depend on it: the claim itself refuses a row older than the cutoff.
  async function expire(): Promise<Expired> {
    try {
      return await repo.deleteOlderThan(deps.cutoff());
    } catch (e) {
      console.error('[capture] expired screenshot sweep failed:', brief(e));
      return [];
    }
  }

  // A claimed row nobody reads (a `finish` or an `answer` that threw after its write) holds the VR runs until the
  // boot or the 24 h expiry; with no read of it in this process it is open again, to be asked or read again.
  async function requeueStranded(): Promise<void> {
    try {
      const requeued = await repo.requeueUnfinished(deps.live);
      for (const { chatId, count } of requeued) console.warn('[capture] claimed screenshots with no read in flight were re-queued:', { chatId, count });
    } catch (e) {
      console.error('[capture] re-queueing the stranded screenshots failed:', brief(e));
    }
  }

  async function sweep(): Promise<void> {
    await deps.reportExpired(await expire());
    await requeueStranded();
  }

  return { expire, requeueStranded, sweep };
}
