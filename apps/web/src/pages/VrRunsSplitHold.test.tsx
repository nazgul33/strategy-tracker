// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { VR_SUMMARY, VR_SUMMARY_FRESH } from '../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrRunsPage } = await import('./VrRuns');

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

describe('VrRunsPage split hold badge', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('marks a summary with a splitHold and no other', async () => {
    const hold = { effectiveOn: '2026-12-08', numerator: 1, denominator: 10 };
    installFetchStub([{ url: '/api/vr/runs', json: [{ ...VR_SUMMARY, splitHold: hold }, { ...VR_SUMMARY_FRESH, splitHold: null }] }]);
    await act(async () => root.render(d(VrRunsPage)));
    await flush();
    const badge = document.querySelector('[data-testid="splitHoldBadge-5"]')!;
    expect(badge.textContent).toBe('Split hold');
    expect(badge.getAttribute('title')).toBe('Held for the 1-for-10 split of 2026-12-08');
    expect(document.querySelector('[data-testid="splitHoldBadge-6"]')).toBeNull();
  });
});
