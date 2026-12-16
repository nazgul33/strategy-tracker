// The page a pending review sits in, for its tests: it holds the groups as a page's read does, answers a re-read from `server.groups`, records
// every press and answers each from `server.answers`. React and the view load inside the function because they have to load after
// GlobalRegistrator.register().
import type { ReactNode } from 'react';
import type { DayResultWire, DayStatusWire, PressBodyWire, PressResultWire, ViewGroupWire } from '../components/pending/pendingViewTypes';
import type { ReviewAdapter } from '../components/pending/reviewAdapter';
import { pendingReviewKit } from './pendingReviewKit';

export const dayResult = (day: string, groups: string[], status: DayStatusWire, over: Partial<DayResultWire> = {}): DayResultWire => ({
  day, groups, status, booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [], ...over,
});

export interface PageProps {
  adapter: ReviewAdapter;
  /** A run head per run id; a run with none has no head. */
  heads?: Record<number, ReactNode>;
  reading?: boolean;
}

export async function pendingReviewPage() {
  const kit = await pendingReviewKit();
  const { PendingReview } = await import('../components/pending/PendingReview');
  const { React, act, d } = kit;

  const server = {
    /** What the next read answers. */
    groups: [] as ViewGroupWire[],
    presses: [] as { runId: number; body: PressBodyWire }[],
    /** One answer per press, in order; an Error is thrown. */
    answers: [] as (PressResultWire | Error)[],
    reads: 0,
    /** How often the view said a press was over. */
    pressed: 0,
    /** What the view said of its press, in order: true when one begins, false when it is over (and once when the view mounts). */
    busy: [] as boolean[],
    /** The page's own re-read, as an edit or an upload starts one. */
    reread: async (): Promise<void> => {},
  };

  const press: ReviewAdapter['press'] = async (runId, body) => {
    server.presses.push({ runId, body });
    const answer = server.answers.shift() ?? { days: [], ask: null };
    if (answer instanceof Error) throw answer;
    return answer;
  };

  function Page({ adapter, heads = {}, reading = false }: PageProps) {
    const [groups, setGroups] = React.useState(server.groups);
    const [busy, setBusy] = React.useState(false);
    const reread = async () => {
      setBusy(true);
      server.reads += 1;
      await Promise.resolve();
      setGroups(server.groups);
      setBusy(false);
    };
    server.reread = reread;
    const runs = [...new Set(groups.map((g) => g.runId))].map((runId) => ({
      runId,
      ...(runId in heads ? { head: heads[runId] } : {}),
      groups: groups.filter((g) => g.runId === runId),
    }));
    return d(PendingReview, {
      runs, today: '2026-12-15', adapter, reread, reading: reading || busy,
      onPressed: () => { server.pressed += 1; },
      onBusyChange: (on) => { server.busy.push(on); },
    });
  }

  /** Mounts the page over `groups`, with nothing pressed or read yet. */
  async function open(groups: ViewGroupWire[], props: PageProps): Promise<void> {
    Object.assign(server, { groups, presses: [], answers: [], reads: 0, pressed: 0, busy: [] });
    await kit.mount(d(Page, props));
  }

  /** Lets a press, its re-read and what follows them run to the end. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }

  return { ...kit, PendingReview, Page, server, press, open, settle };
}
