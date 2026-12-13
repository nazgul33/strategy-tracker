// The Vision review page on Infinite Buying's source: the shared routes with ?strategy=ib, its own run link.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VisionReviewEntryDto } from '../api.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { EDITED, entry, REJECTED, SUMMARY_ROUTE } from '../testing/visionReview';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register(): a hoisted import binds to the
// real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VisionReviewPage } = await import('./VisionReview');
const { IB_VISION_REVIEW } = await import('../visionreviewsources');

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

describe('VisionReviewPage for IB', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: ReturnType<typeof installFetchStub>;
  let listed: string[];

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

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  async function render(list: VisionReviewEntryDto[]) {
    let entries = list;
    const listRoute = { url: '/api/vision-reviews?strategy=ib', json: { entries } };
    calls = installFetchStub([
      SUMMARY_ROUTE,
      { method: 'DELETE', url: '/api/vision-reviews/3', json: { ok: true } },
      listRoute,
      { url: '/api/vision-reviews?strategy=mr', json: { entries: [entry(99, [EDITED], 'MRONLY')] } },
    ]);
    listed = [];
    // A reload after the delete must see the server's new state.
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method === 'GET') listed.push(String(input));
      if (method === 'DELETE' && String(input).includes('/api/vision-reviews/3')) {
        entries = entries.filter((e) => e.captureId !== 3);
        listRoute.json = { entries };
      }
      return stubbed(input, init);
    }) as typeof fetch;
    await act(async () => {
      root.render(d(VisionReviewPage, IB_VISION_REVIEW));
    });
    await flush();
  }

  const button = (text: string) => {
    const b = Array.from(container.querySelectorAll('button')).find((x) => x.textContent === text);
    if (!b) throw new Error(`button ${text} not found`);
    return b as HTMLButtonElement;
  };
  const click = async (text: string) => {
    await act(async () => {
      button(text).click();
    });
    await flush();
  };
  const cards = () => Array.from(container.querySelectorAll('[data-capture]'));

  it('lists what vision read against what was booked, from the IB route only', async () => {
    await render([entry(3, [EDITED], 'SOXL'), entry(5, [REJECTED], 'TQQQ')]);

    expect(listed.filter((u) => !u.includes('/summary'))).toEqual(['/api/vision-reviews?strategy=ib']);
    expect(listed.filter((u) => u.includes('/summary'))).toEqual(['/api/vision-reviews/summary?strategy=ib&days=30']);
    expect(container.textContent).toContain('Vision review');
    expect(cards().length).toBe(2);
    const first = cards()[0]!;
    expect(first.textContent).toContain('SOXL');
    expect(first.querySelector('[data-fill="11"][data-row="detected"] [data-field="price"]')!.textContent).toBe('$123.45');
    expect(first.querySelector('[data-fill="11"][data-row="final"] [data-field="price"]')!.textContent).toBe('$125.50');
    expect(first.querySelector('[data-fill="11"][data-row="final"] [data-field="price"]')!.getAttribute('data-changed')).toBe('true');
    expect(first.textContent).toContain('Edited');
    expect(cards()[1]!.textContent).toContain('TQQQ');
    expect(container.textContent).not.toContain('MRONLY');
  });

  it('links an entry to its IB run and shows the screenshot from the capture route', async () => {
    await render([entry(3, [EDITED], 'SOXL')]);
    const card = cards()[0]!;
    const run = Array.from(card.querySelectorAll('a')).find((a) => a.textContent === 'Run #7') as HTMLAnchorElement;
    expect(run.getAttribute('href')).toBe('#/ib/7');
    const image = card.querySelector('a[href="/api/captures/3/image?v=20480"]') as HTMLAnchorElement;
    expect(image.target).toBe('_blank');
    expect(image.querySelector('img')!.getAttribute('src')).toBe('/api/captures/3/image?v=20480');
  });

  it('Delete calls the IB route and the entry goes', async () => {
    await render([entry(3, [EDITED], 'SOXL'), entry(5, [REJECTED], 'TQQQ')]);
    await click('Delete');
    await click('Delete for real');

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['DELETE /api/vision-reviews/3']);
    expect(cards().length).toBe(1);
    expect(cards()[0]!.textContent).toContain('TQQQ');
    expect(container.textContent).not.toContain('SOXL');
  });

  it('an empty list shows the empty note', async () => {
    await render([]);
    expect(cards().length).toBe(0);
    expect(container.textContent).toContain(
      'No screenshots kept for review yet. You are asked whether to keep one when you confirm a fill you edited, or reject one.',
    );
  });
});
