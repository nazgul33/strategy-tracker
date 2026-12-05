// 161.42: the split banners stay busy until the page has read the run again (`onChanged` resolves), so that a second press cannot post again.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExpectedSplitDto, IbSplitBlockDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_ASSUMED_SPLIT, IB_RUN, IB_SPLIT_HOLD } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSplitBanner } = await import('./IbSplitBanner');
const { IbHoldBanner } = await import('./IbHoldBanner');
const { IbExpectedSplitBanner } = await import('./IbExpectedSplitBanner');
const { IbSplitMergeBanner } = await import('./IbSplitMergeBanner');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const DAY = '2026-12-08';
const HELD = { ...IB_RUN, status: 'paused' as const, holdReason: 'split-suspected' as const };
const EXPECTED: IbExpectedSplitDto = { entryId: 7, effectiveOn: '2026-12-07', numerator: 2, denominator: 1, ratioText: '2 : 1' };
const MERGE: IbSplitBlockDto = { kind: 'merge', ownerOn: DAY, providerOn: '2026-12-10', ratioNum: 2, ratioDen: 1 };

interface Scenario {
  name: string;
  testId: string;
  render: (onChanged: () => Promise<void>) => ReturnType<typeof d>;
  /** Presses what sends the request. */
  trigger: () => Promise<void>;
  /** The request it sends. */
  url: string;
}

const SCENARIOS: Scenario[] = [
  {
    name: 'IbSplitBanner',
    testId: 'ibSplitBanner',
    url: '/api/ib/runs/5/corrections',
    render: (onChanged) => d(IbSplitBanner, { runId: 5, splits: [IB_ASSUMED_SPLIT], today: '2026-12-09', onChanged }),
    trigger: () => h.clickId(`ibSplitAsAssumed-${DAY}`),
  },
  {
    name: 'IbHoldBanner',
    testId: 'ibHoldBanner',
    url: '/api/ib/runs/5/corrections',
    render: (onChanged) => d(IbHoldBanner, { run: HELD, hold: IB_SPLIT_HOLD, today: DAY, onChanged }),
    trigger: async () => {
      await h.click('No split');
      await h.click('Confirm');
    },
  },
  {
    name: 'IbExpectedSplitBanner',
    testId: 'ibExpectedSplitBanner',
    url: '/api/split-calendar/7/decision',
    render: (onChanged) => d(IbExpectedSplitBanner, { runId: 5, today: DAY, expected: EXPECTED, onChanged }),
    trigger: () => h.click('The calendar is wrong: dismiss'),
  },
  {
    name: 'IbSplitMergeBanner',
    testId: 'ibSplitMergeBanner',
    url: '/api/ib/runs/5/splits/2026-12-08/merge',
    render: (onChanged) => d(IbSplitMergeBanner, { runId: 5, block: MERGE, onChanged }),
    trigger: async () => {
      await h.clickId('ibSplitMergeApart');
      await h.click('Confirm');
    },
  },
];

describe('the split banners stay busy until the page has read the run again', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  beforeEach(() => {
    calls = installFetchStub([
      { method: 'POST', url: '/api/ib/runs/5/corrections', status: 201, json: { id: 9 } },
      { method: 'POST', url: '/api/split-calendar/7/decision', json: { ok: true } },
      { method: 'POST', url: '/merge', status: 204, json: {} },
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

  it.each(SCENARIOS)('$name keeps its buttons off until onChanged resolves (no second post)', async (s) => {
    let release: () => void = () => {};
    let reads = 0;
    const reading = new Promise<void>((resolve) => (release = resolve));
    const onChanged = () => {
      reads += 1;
      return reading;
    };
    await act(async () => root.render(s.render(onChanged)));
    await h.flush();
    const buttons = () => [...document.querySelectorAll(`[data-testid="${s.testId}"] button`)] as HTMLButtonElement[];
    expect(buttons().length).toBeGreaterThan(0);
    expect(buttons().every((b) => !b.disabled)).toBe(true);

    await s.trigger();
    expect(calls.map((c) => c.url)).toEqual([s.url]);
    expect(reads).toBe(1);
    // The request is done and the page is reading: nothing can be pressed yet.
    expect(buttons().every((b) => b.disabled)).toBe(true);
    for (const b of buttons()) await act(async () => b.click());
    await h.flush();
    expect(calls).toHaveLength(1);
    expect(reads).toBe(1);

    await act(async () => release());
    await h.flush();
    expect(buttons().every((b) => !b.disabled)).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
