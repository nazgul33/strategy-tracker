// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunDto } from '../api.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { openSplit } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunsPage } = await import('./MrRuns');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const RUN: RunDto = {
  id: 1, strategyKey: 'mean-reversion', ticker: 'SOXL', name: 'Held run', poolCents: 100_000, costPpm: 700, buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0,
  status: 'active', stateJson: '{}', createdAt: '2026-11-01T00:00:00Z',
};
const HOLD = openSplit({ numerator: 1, denominator: 10 });
const UNREAD = openSplit({ numerator: null, denominator: null });

describe('MrRunsPage split pause line', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (runs: RunDto[]) => {
    installFetchStub([{ url: '/api/notifications', json: { entries: [], nextBefore: null } }, { url: '/api/mr/runs', json: runs }]);
    await act(async () => root.render(d(LangProvider, null, d(MrRunsPage))));
    await flush();
  };
  const badge = (id: number) => document.querySelector(`[data-testid="splitHoldBadge-${id}"]`);

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('the lists and the Dashboard show the open question, also for a run he paused', async () => {
    await mount([
      { ...RUN, status: 'active', splitHold: HOLD, pauseCause: 'split' },
      { ...RUN, id: 2, name: 'Free run', splitHold: null, pauseCause: null },
      { ...RUN, id: 3, name: 'Old row' },
    ]);
    expect(badge(1)!.textContent).toBe('Paused: split 1 for 10, not answered');
    expect(badge(2)).toBeNull();
    expect(badge(3)).toBeNull();
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows[0]!.textContent).toContain('Active');
  });

  it('a run paused by a split with nothing open says to resume it', async () => {
    await mount([
      { ...RUN, status: 'paused', splitHold: null, pauseCause: 'split' },
      { ...RUN, id: 2, status: 'paused', splitHold: null, pauseCause: null },
    ]);
    // the list opens on Active runs
    const filter = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      filter.value = 'all';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(badge(1)!.textContent).toBe('Paused by a split, nothing left to answer: resume it');
    expect(badge(2)).toBeNull();
  });

  it('a split whose ratio could not be read is not worded null:null', async () => {
    await mount([{ ...RUN, splitHold: UNREAD }]);
    expect(badge(1)!.textContent).toBe('Paused: a split, not answered');
  });

  it('is worded in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await mount([{ ...RUN, splitHold: HOLD }, { ...RUN, id: 2, splitHold: UNREAD }]);
    expect(badge(1)!.textContent).toBe('일시정지: 1대 10 분할, 답하지 않음');
    expect(badge(2)!.textContent).toBe('일시정지: 주식 분할, 답하지 않음');
  });
});
