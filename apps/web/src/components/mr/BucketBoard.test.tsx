import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { DEFAULT_MAX_AGE_DAYS } from '@st/core';
import { DEFAULT_MR_PARAMS } from '@st/strategies';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register(); see FillTable.test.tsx.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrBucketBoard } = await import('./BucketBoard');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const held = (index: number): import('../../api').BucketDto => ({
  index,
  state: 'held',
  shares: 10,
  buyPrice: '3499900',
  buyFeeCents: 50,
  filledOn: '2026-11-02',
});

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  localStorage.setItem('st-lang', 'en');
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  if (root) act(() => root.unmount());
  container.remove();
  localStorage.removeItem('st-lang');
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

function render(node: React.ReactElement) {
  root = createRoot(container);
  return act(() => root.render(d(LangProvider, null, node)));
}

function warned(): boolean[] {
  return [...container.querySelectorAll('tbody tr')].map((tr) => tr.className.includes('bg-warning'));
}

describe('MrBucketBoard', () => {
  it('has headers of their own, with no placeholders left in', async () => {
    await render(d(MrBucketBoard, { buckets: [held(0)], ages: { '0': 1 } }));
    const headers = [...container.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(headers).toEqual(['Bucket', 'Status', 'Shares', 'Buy price', 'Age (days)', 'Value']);
    for (const h of headers) expect(h).not.toMatch(/[{}]/);
  });

  it('shares the planner default for the forced-exit age', () => {
    expect(DEFAULT_MAX_AGE_DAYS).toBe(20);
    expect(DEFAULT_MAX_AGE_DAYS).toBe(DEFAULT_MR_PARAMS.maxAgeDays);
  });

  it('warns only from the forced-exit age when the page passes no max age', async () => {
    await render(
      d(MrBucketBoard, {
        buckets: [held(0), held(1), held(2), held(3)],
        ages: { '0': 5, '1': 19, '2': 20, '3': 21 },
      }),
    );
    expect(warned()).toEqual([false, false, true, true]);
  });

  it('keeps the max age a caller passes (the simulator)', async () => {
    await render(d(MrBucketBoard, { buckets: [held(0), held(1)], ages: { '0': 4, '1': 5 }, maxAgeDays: 5 }));
    expect(warned()).toEqual([false, true]);
  });
});
