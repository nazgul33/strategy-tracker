// The IB banner of a split pause: the orders to cancel at the broker, the words beside its one Resume, and the run paused with nothing open.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedSplitDto, IbDayCancelDto, IbRunDto } from '../../api.ib.types';
import type { OpenSplitDto } from '../../api.splitpause.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_ASSUMED_SPLIT, IB_DETAIL, IB_RUN, IB_SPLIT_HOLD, ibDayCancel } from '../../testing/ib';
import { CANCEL_LINES, openSplit, STAYS_TEXT } from '../../testing/splitPause';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbHoldBanner } = await import('./IbHoldBanner');

const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const HELD: IbRunDto = { ...IB_RUN, status: 'paused', pauseCause: 'split' };
const OWN: IbRunDto = { ...IB_RUN, status: 'paused', pauseCause: null };
const CHECK = openSplit({ found: 'recorded', question: false });
const UNTIL = 'The run stays paused until you resume it.';
const MEANS =
  'The run stays paused until you resume it. Resume means the count is right. If it is wrong, fix it under "A split is assumed" below first.';
const NO_SHARES = 'The run counts no shares now, so there is no count to check. Resume it when you want it to go on.';

interface Over {
  run?: IbRunDto;
  shares?: number;
  dayCancel?: IbDayCancelDto | null;
  assumedSplits?: IbAssumedSplitDto[];
  stale?: boolean;
}

describe('IbHoldBanner: what to cancel and the one Resume', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let resumed: number;

  const mount = async (hold: OpenSplitDto | null, over: Over = {}) => {
    const { run = HELD, shares = 20, dayCancel = ibDayCancel(), assumedSplits = [], stale } = over;
    await act(async () => root.render(null));
    await act(async () =>
      root.render(
        React.createElement(IbHoldBanner, {
          run, hold, books: { ...IB_DETAIL.books, shares }, today: '2026-12-09', dayCancel, assumedSplits, stale,
          onChanged: async () => {},
          onResume: async () => void (resumed += 1),
        }),
      ),
    );
    await h.flush();
  };
  const banner = () => document.querySelector('[data-testid="ibHoldBanner"]');
  const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent;
  const buttons = () => [...document.querySelectorAll('[data-testid="ibHoldBanner"] button')].map((b) => b.textContent);
  const lines = () => [...document.querySelectorAll('[data-testid="cancelOrders"] li')].map((li) => li.textContent);

  beforeEach(() => {
    resumed = 0;
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('names the orders to cancel in every state', async () => {
    const states = [CHECK, openSplit({ found: 'pending' }), openSplit({ found: 'due' }), IB_SPLIT_HOLD, openSplit({ found: 'recorded' }), openSplit({ found: 'removed', question: false })];
    for (const hold of states) {
      await mount(hold);
      expect(lines(), hold.found).toEqual(CANCEL_LINES);
    }
  });

  it('has no list with no voided day, and none once a new list stands (the orders card has it then)', async () => {
    await mount(CHECK, { dayCancel: null });
    expect(lines()).toEqual([]);
    await mount(CHECK, { dayCancel: ibDayCancel({ replacesAt: '04:30' }) });
    expect(lines()).toEqual([]);
    await mount(CHECK, { dayCancel: ibDayCancel({ orders: [], unreadable: true }) });
    expect(text('cancelOrdersUnreadable')).toContain('cancel every open order of this run sent today');
  });

  it('says what Resume means once, and where a wrong count is fixed only with that card below', async () => {
    await mount(CHECK, { assumedSplits: [IB_ASSUMED_SPLIT] });
    expect(text('splitUntilResume')).toBe(MEANS);
    expect(banner()!.textContent!.split(UNTIL)).toHaveLength(2);
    expect(buttons()).toEqual(['Resume']);
    await h.click('Resume');
    expect(resumed).toBe(1);
    // no split of that day is assumed: there is no card to point at
    await mount(CHECK);
    expect(text('splitUntilResume')).toBe(UNTIL);
    // a removed split keeps its own sentence
    await mount(openSplit({ found: 'removed', question: false }), { assumedSplits: [IB_ASSUMED_SPLIT] });
    expect(text('splitUntilResume')).toBe(UNTIL);
  });

  it('paused by him: the heading says the run stays paused, and it is not said again', async () => {
    await mount(CHECK, { run: OWN });
    expect(text('splitUntilResume')).toBeUndefined();
    await mount(CHECK, { run: OWN, assumedSplits: [IB_ASSUMED_SPLIT] });
    expect(text('splitUntilResume')).toBe(MEANS.slice(UNTIL.length + 1));
    expect(banner()!.textContent!.split('until you resume it')).toHaveLength(2);
  });

  it('says both counts where the assumed split alone gives another count than the run counts', async () => {
    await mount(CHECK, { shares: 45, assumedSplits: [IB_ASSUMED_SPLIT] });
    expect(text('ibHoldCounts')).toBe('The run counts 45 shares now. Compare with the broker, then resume.');
    expect(text('ibHoldSplitCounts')).toBe('The split alone turns 10 shares into 20; the rest is fills dated since.');
    await mount(CHECK, { shares: 20, assumedSplits: [IB_ASSUMED_SPLIT] });
    expect(text('ibHoldSplitCounts')).toBeUndefined();
    // a later split is assumed too: the difference is not the fills alone
    await mount(CHECK, { shares: 45, assumedSplits: [IB_ASSUMED_SPLIT, { ...IB_ASSUMED_SPLIT, effectiveOn: '2026-12-09' }] });
    expect(text('ibHoldSplitCounts')).toBeUndefined();
  });

  it('with no shares says there is no count to check in place of the counts', async () => {
    await mount(CHECK, { shares: 0 });
    expect(text('ibHoldNoShares')).toBe(NO_SHARES);
    expect(text('ibHoldCounts')).toBeUndefined();
    expect(banner()!.textContent).not.toContain('0 shares');
    expect(buttons()).toEqual(['Resume']);
  });

  it('paused by a split with nothing open: the line, the orders and Resume', async () => {
    await mount(null);
    expect(text('splitPauseLine')).toBe('Paused by a split, nothing left to answer: resume it');
    expect(lines()).toEqual(CANCEL_LINES);
    expect(text('splitUntilResume')).toBe(UNTIL);
    expect(buttons()).toEqual(['Resume']);
    await h.click('Resume');
    expect(resumed).toBe(1);
    await mount(null, { dayCancel: null });
    expect(buttons()).toEqual(['Resume']);
  });

  it('nothing open and not paused by a split: no banner', async () => {
    for (const run of [OWN, IB_RUN]) {
      await mount(null, { run });
      expect(banner(), run.status).toBeNull();
    }
  });

  it('paused by him, then the split: it says the run stays paused', async () => {
    await mount(CHECK, { run: OWN });
    expect(text('splitPauseStays')).toBe(STAYS_TEXT);
    expect(lines()).toEqual(CANCEL_LINES);
    expect(buttons()).toEqual(['Resume']);
  });

  it('offers no Resume on a run read before a failed read: it may have gone on already', async () => {
    await mount(CHECK, { stale: true, assumedSplits: [IB_ASSUMED_SPLIT] });
    expect(buttons()).toEqual([]);
    expect(text('splitUntilResume')).toBeUndefined();
    expect(banner()).toBeNull();
    await mount(null, { stale: true });
    expect(banner()).toBeNull();
  });
});
