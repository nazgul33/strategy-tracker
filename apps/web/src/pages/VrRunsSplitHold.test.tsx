// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { VR_SUMMARY, VR_SUMMARY_FRESH } from '../testing/vr';
import { flush } from '../testing/flush';
import { openSplit } from '../testing/splitPause';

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

describe('VrRunsPage split pause line', () => {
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
    const hold = openSplit({ numerator: 1, denominator: 10 });
    installFetchStub([{ url: '/api/vr/runs', json: [{ ...VR_SUMMARY, splitHold: hold }, { ...VR_SUMMARY_FRESH, splitHold: null }] }]);
    await act(async () => root.render(d(VrRunsPage)));
    await flush();
    const badge = document.querySelector('[data-testid="splitHoldBadge-5"]')!;
    expect(badge.textContent).toBe('Paused: split 1 for 10, not answered');
    expect(document.querySelector('[data-testid="splitHoldBadge-6"]')).toBeNull();
  });

  it('a run paused by a split with nothing open says to resume it', async () => {
    installFetchStub([{
      url: '/api/vr/runs',
      json: [
        { ...VR_SUMMARY, status: 'paused', pauseCause: 'split', splitHold: null },
        { ...VR_SUMMARY_FRESH, pauseCause: null, splitHold: null },
      ],
    }]);
    await act(async () => root.render(d(VrRunsPage)));
    await flush();
    expect(document.querySelector('[data-testid="splitHoldBadge-5"]')!.textContent).toBe('Paused by a split, nothing left to answer: resume it');
    // he paused this one himself
    expect(document.querySelector('[data-testid="splitHoldBadge-6"]')).toBeNull();
  });

  it('a run with shares and an open split has no Value', async () => {
    const value = (row: number) => document.querySelectorAll('tbody tr')[row]!.querySelectorAll('td')[5]!.textContent;
    installFetchStub([{
      url: '/api/vr/runs',
      json: [
        { ...VR_SUMMARY, status: 'paused', pauseCause: 'split', splitHold: openSplit() },
        { ...VR_SUMMARY_FRESH, valueCents: 0, splitHold: openSplit() },
        { ...VR_SUMMARY, id: 7, splitHold: null },
      ],
    }]);
    await act(async () => root.render(d(VrRunsPage)));
    await flush();
    expect([value(0), value(1), value(2)]).toEqual(['—', '$0.00', '$9,098.46']);
  });
});
