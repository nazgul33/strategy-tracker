// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunDto } from '../api.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RunsListPage } = await import('./RunsList');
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
const HOLD = { effectiveOn: '2026-12-08', numerator: 1, denominator: 10 };

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('RunsListPage split hold badge', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (runs: RunDto[]) => {
    installFetchStub([{ url: '/api/notifications', json: { entries: [], nextBefore: null } }, { url: '/api/runs', json: runs }]);
    await act(async () => root.render(d(LangProvider, null, d(RunsListPage))));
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

  it('marks a run with a splitHold and no other', async () => {
    await mount([{ ...RUN, splitHold: HOLD }, { ...RUN, id: 2, name: 'Free run', splitHold: null }, { ...RUN, id: 3, name: 'Old row' }]);
    expect(badge(1)!.textContent).toBe('Split hold');
    expect(badge(1)!.getAttribute('title')).toBe('Held for the 1-for-10 split of 2026-12-08');
    expect(badge(2)).toBeNull();
    expect(badge(3)).toBeNull();
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows[0]!.textContent).toContain('Active');
  });

  it('a hold whose ratio could not be read says the ratio is unknown, never null:null', async () => {
    await mount([{ ...RUN, splitHold: { effectiveOn: '2026-12-08', numerator: null, denominator: null } }]);
    expect(badge(1)!.textContent).toBe('Split hold');
    expect(badge(1)!.getAttribute('title')).toBe('Held for the split of 2026-12-08: ratio unknown');
  });

  it('is worded in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await mount([{ ...RUN, splitHold: HOLD }, { ...RUN, id: 2, splitHold: { effectiveOn: '2026-12-08', numerator: null, denominator: null } }]);
    expect(badge(1)!.textContent).toBe('분할 보류');
    expect(badge(2)!.getAttribute('title')).toBe('2026-12-08자 분할 때문에 보류 중: 비율 미확인');
  });
});
