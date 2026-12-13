import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VisionReviewEntryDto } from '../api.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { EDITED, entry, SUMMARY_ROUTE } from '../testing/visionReview';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VisionReviewPage } = await import('./VisionReview');
const { MR_VISION_REVIEW } = await import('../visionreviewsources');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('the test sample button of a Vision review card', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let marked: boolean;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    marked = false;
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });
  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  const button = (text: string) => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent === text);
    if (!b) throw new Error(`button ${text} not found`);
    return b as HTMLButtonElement;
  };
  const click = async (el: Element) => {
    await act(async () => {
      el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    await flush();
  };

  it('opens the popup; marking closes it and the page reads its list again, so the badge shows', async () => {
    const reads = {
      marked: false,
      reads: [{ id: 11, disposition: 'row', outcome: 'confirmed', sampleExpected: false, side: 'buy', ticker: 'AAPL', shares: 10, price: '1234500', filledOn: '2026-11-10', fee: null, orderType: null, orderPrice: null, orderedShares: null, orderTime: null, final: null }],
    };
    let listReads = 0;
    const calls = installFetchStub([SUMMARY_ROUTE, { url: '/api/vision-reviews/3/sample-reads', json: reads }, { method: 'POST', url: '/api/vision-reviews/3/sample', json: { ok: true } }]);
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/api/vision-reviews?strategy=')) {
        listReads += 1;
        const entries: VisionReviewEntryDto[] = [entry(3, [EDITED])];
        entries[0]!.sampleMarked = marked;
        return Promise.resolve(new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } }));
      }
      if (String(input).endsWith('/sample') && init?.method === 'POST') marked = true;
      return stubbed(input, init);
    }) as typeof fetch;
    await act(async () => {
      root.render(d(VisionReviewPage, MR_VISION_REVIEW));
    });
    await flush();
    expect(container.querySelector('[data-testid="sample-badge"]')).toBeNull();
    expect(document.querySelector('[role=dialog]')).toBeNull();

    await click(button('Use as test sample'));
    expect(document.querySelector('[role=dialog]')!.textContent).toContain('go into the code repository');
    await click(button('Mark as sample'));

    expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([{ reads: [11] }]);
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(listReads).toBe(2);
    expect(container.querySelector('[data-testid="sample-badge"]')!.textContent).toBe('Test sample');
  });
});
