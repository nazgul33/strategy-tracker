// A closed run is a record: its page says when it closed, offers no split merge and no removal of an owner's split, and words a split after the close.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_ASSUMED_SPLIT, IB_RUN, ibLog, ibPlan, ibRunDetail } from '../testing/ib';
import { IB_RUN_CYCLES, IB_RUN_DAYS } from '../testing/ibCycles';
import { IB_CHECK_SAME } from '../testing/ibEntries';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');
const { IbLogEntry } = await import('../components/ib/IbLogEntry');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const MERGE = { kind: 'merge', ownerOn: '2026-12-08', providerOn: '2026-12-10', ratioNum: 2, ratioDen: 1 } as const;
const OWNER_SPLIT = { ...IB_ASSUMED_SPLIT, source: 'owner' as const };
const LATER = { effectiveOn: '2026-12-20', ratioNum: 2, ratioDen: 1, afterClose: true };
const CLOSED_TEXT = 'The stock split 2-for-1 on 2026-12-20, after this run was closed. This run does not count it: its prices and share counts stay as they were.';

describe('IbRunPage: a closed run', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let detail: unknown;
  let cycles: unknown;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const mount = async () => {
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  };
  const closedWith = (run: Parameters<typeof ibRunDetail>[0], plan: Parameters<typeof ibPlan>[0] = {}) => ibRunDetail({ status: 'closed', ...run }, { plan: ibPlan(plan) });

  beforeEach(() => {
    detail = closedWith({ closedOn: '2026-12-09' });
    cycles = IB_RUN_CYCLES;
    installFetchStub([
      { url: '/corrections', json: [] },
      { url: '/notifications', json: [] },
      { url: '/days?', json: { days: IB_RUN_DAYS, total: 29 } },
      {
        url: '/api/ib/runs/5/cycles',
        get json() {
          return cycles;
        },
      },
      { url: '/fills', json: [] },
      {
        url: '/api/ib/runs/5',
        get json() {
          return detail;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a closed run with closedOn shows ib.closedRecord with the date; with closedOn null or absent, nothing', async () => {
    await mount();
    expect(byId('ibClosedRecord')!.textContent).toBe(
      'Closed on 2026-12-09. Nothing dated after that day can be booked, and splits after it do not change this run: they are listed on the Cycles tab.',
    );
    const absent = closedWith({});
    delete (absent.run as { closedOn?: string | null }).closedOn;
    for (const next of [closedWith({ closedOn: null }), absent]) {
      detail = next;
      await act(async () => root.render(null));
      await mount();
      expect(byId('ibClosedRecord')).toBeNull();
    }
  });

  it('an open run with a closedOn shows no closed line', async () => {
    detail = ibRunDetail({ closedOn: '2026-12-09' });
    await mount();
    expect(byId('ibClosedRecord')).toBeNull();
  });

  it("a closed run shows no IbSplitMergeBanner and no owner's split removal on its split banner", async () => {
    detail = closedWith({ closedOn: '2026-12-09' }, { blocked: 'split-merge', splitBlock: MERGE, assumedSplits: [OWNER_SPLIT] });
    await mount();
    expect(byId('ibSplitBanner')).not.toBeNull();
    expect(byId('ibSplitMergeBanner')).toBeNull();
    expect(byId('ibSplitRemove-2026-12-08')).toBeNull();
  });

  it("a run that is not closed keeps the merge banner and the owner's split removal", async () => {
    detail = ibRunDetail({}, { plan: ibPlan({ blocked: 'split-merge', splitBlock: MERGE, assumedSplits: [OWNER_SPLIT] }) });
    await mount();
    expect(byId('ibSplitMergeBanner')).not.toBeNull();
    expect(byId('ibSplitRemove-2026-12-08')).not.toBeNull();
  });

  it('the Cycles tab and a log entry of a closed run word its later split ib.laterSplitClosed', async () => {
    // The closed run's last cycle never ended, so it is the one that is open on the tab.
    cycles = [{ ...IB_RUN_CYCLES[0]!, laterSplits: [LATER] }, ...IB_RUN_CYCLES.slice(1)];
    await mount();
    await act(async () => (byId('ibTab-cycles') as HTMLButtonElement).click());
    await flush();
    expect(byId('ibRunCyclesPanel')!.textContent).toContain(CLOSED_TEXT);

    restoreFetch();
    installFetchStub([{ url: '/log/21/check', json: IB_CHECK_SAME }]);
    await act(async () => root.render(d(IbLogEntry, { runId: IB_RUN.id, entry: ibLog({ checkable: false, laterSplits: [LATER] }) })));
    await flush();
    expect(container.textContent).toContain(CLOSED_TEXT);
  });
});
