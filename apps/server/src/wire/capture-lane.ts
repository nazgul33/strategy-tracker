import { brief } from './capture-queue-parts';

// The reader lane: screenshot reads run one at a time per chat, in the order they were claimed, off the update
// handler that claimed them. A job never throws out of the lane: its failure is logged and the next job runs.
export interface Lane {
  /** True for the lane tests use: `enqueue` answers when its job has run, so the code that queued it can follow on without a wait of its own. */
  readonly inline?: boolean;
  /** Queues a read of the row `id` behind the chat's earlier ones. The real lane answers at once; the inline lane answers when the job has run. */
  enqueue(chatId: string, id: number, job: () => Promise<void>): Promise<void>;
  /** The ids of the rows the lane is running or has queued, in any chat. */
  ids(): Set<number>;
  /** Resolves once every job queued so far has run (jobs queued meanwhile are waited for too). */
  settled(): Promise<void>;
}

export function makeLane(opts: { inline?: boolean } = {}): Lane {
  const tails = new Map<string, Promise<void>>();
  const held = new Map<number, number>();
  const hold = (id: number): void => void held.set(id, (held.get(id) ?? 0) + 1);
  const release = (id: number): void => {
    const n = (held.get(id) ?? 1) - 1;
    if (n <= 0) held.delete(id);
    else held.set(id, n);
  };
  return {
    inline: opts.inline === true,
    enqueue(chatId, id, job) {
      hold(id);
      const run = (tails.get(chatId) ?? Promise.resolve()).then(async () => {
        try {
          await job();
        } catch (e) {
          console.error('[capture] a screenshot read failed in the lane:', { id }, brief(e));
        } finally {
          release(id);
        }
      });
      tails.set(chatId, run);
      void run.then(() => { if (tails.get(chatId) === run) tails.delete(chatId); });
      return opts.inline ? run : Promise.resolve();
    },
    ids: () => new Set(held.keys()),
    async settled() {
      while (tails.size > 0) await Promise.all([...tails.values()]);
    },
  };
}

/** A lane for tests: the handler that queues a read waits for it. */
export const makeInlineLane = (): Lane => makeLane({ inline: true });
