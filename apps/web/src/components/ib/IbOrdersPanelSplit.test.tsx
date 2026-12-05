// The sentences of a plan blocked by a split, and the note of a press that held the run for a pre-market jump.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DETAIL, ibPlan } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');

const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const reference = { method: 'POST' as const, url: '/api/ib/runs/5/reference', status: 200, json: { outcome: 'split-held', resent: false } as unknown };
const blockedPlan = (blocked: 'split-merge' | 'split-books' | 'split-jump') =>
  ibPlan({ blocked, orders: [], explain: [], lastClose: null, ref: null, provisional: true });

describe('IbOrdersPanel with a split', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (detail: IbRunDetailDto) => {
    await act(async () => root.render(React.createElement(IbOrdersPanel, { detail, onChanged: () => {} })));
    await h.flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    installFetchStub([reference]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it.each([
    ['split-merge', 'No orders for this day: a split you entered and the provider\'s split a few days apart may be the same split, and both count now. Decide above.'],
    ['split-books', 'No orders for this day: the assumed split leaves the books below zero. Answer the split above.'],
    ['split-jump', 'No orders for this day: the pre-market price moved like a stock split.'],
  ] as const)('a plan blocked as %s shows its sentence and no buttons', async (blocked, sentence) => {
    await render({ ...IB_DETAIL, plan: blockedPlan(blocked) });
    expect(byId('ibBlocked')!.textContent).toBe(sentence);
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('every new key is in the Korean catalog with the same placeholders', () => {
    const keys = [
      'ib.blocked.splitMerge', 'ib.blocked.splitBooks', 'ib.blocked.splitJump', 'ib.fetchRef.splitHeld', 'ib.hold.textPremarket', 'ib.hold.premarket',
      'ib.splitAssumed.breaks', 'ib.splitAssumed.textEmptied', 'ib.splitAssumed.textOwnerEmptied', 'ib.splitMismatch',
    ];
    const placeholders = (v: string) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of keys) {
      const en = lookup('en', key);
      const ko = lookup('ko', key);
      expect(en, key).not.toBe(key);
      expect(ko, key).not.toBe(en);
      expect(placeholders(ko), key).toEqual(placeholders(en));
    }
  });

  it('a press that held the run for a pre-market jump says so in the warning tone', async () => {
    await render({ ...IB_DETAIL, plan: ibPlan({ provisional: true }), nowTime: '05:00' });
    await act(async () => (byId('ibFetchRef') as HTMLButtonElement).click());
    await h.flush();
    const note = byId('ibFetchRefNote')!;
    expect(note.textContent).toBe('The pre-market price moved like a stock split, so the run is paused; answer above.');
    expect(note.className).toContain('text-warning');
  });
});
