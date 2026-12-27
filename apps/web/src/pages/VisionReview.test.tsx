import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VisionReviewEntryDto, VisionReviewFillDto } from '../api.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { EDITED, entry, FEELESS, READ, REJECTED, TYPED_FEE, UNEDITED, SUMMARY_ROUTE } from '../testing/visionReview';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — see
// components/mr/PendingReview.test.tsx: a hoisted import binds to the real DOM and onChange
// silently breaks.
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

describe('VisionReviewPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let entries: VisionReviewEntryDto[];
  let calls: ReturnType<typeof installFetchStub>;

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
    entries = list;
    const listRoute = { url: '/api/vision-reviews', json: { entries } };
    calls = installFetchStub([
      SUMMARY_ROUTE,
      { method: 'DELETE', url: '/api/vision-reviews/3', json: { ok: true } },
      listRoute,
    ]);
    // A reload after delete must see the server's new state.
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/api/vision-reviews/3') && (init?.method ?? 'GET') === 'DELETE') {
        entries = entries.filter((e) => e.captureId !== 3);
        listRoute.json = { entries };
      }
      return stubbed(input, init);
    }) as typeof fetch;
    await act(async () => {
      root.render(d(VisionReviewPage, MR_VISION_REVIEW));
    });
    await flush();
  }

  const button = (text: string, within: ParentNode = container) => {
    const b = Array.from(within.querySelectorAll('button')).find((x) => x.textContent === text);
    if (!b) throw new Error(`button ${text} not found`);
    return b as HTMLButtonElement;
  };
  const cards = () => Array.from(container.querySelectorAll('[data-capture]'));
  const rowOf = (card: Element, fillId: number, kind: 'detected' | 'final') =>
    card.querySelector(`[data-fill="${fillId}"][data-row="${kind}"]`) as HTMLElement;
  const cell = (row: HTMLElement, field: string) => row.querySelector(`[data-field="${field}"]`) as HTMLElement;

  it('lists one entry per kept screenshot with its image and fills', async () => {
    await render([entry(3, [EDITED, UNEDITED], 'AAPL'), entry(5, [REJECTED], 'SOXL')]);

    expect(container.textContent).toContain('Vision review');
    expect(cards().length).toBe(2);
    const first = cards()[0]!;
    expect(first.textContent).toContain('AAPL');
    expect(first.querySelector('[data-row=detected][data-fill="11"]')).toBeTruthy();
    expect(first.querySelector('[data-row=detected][data-fill="12"]')).toBeTruthy();
    expect(cards()[1]!.textContent).toContain('SOXL');

    const link = first.querySelector('a[href="/api/captures/3/image?v=20480"]') as HTMLAnchorElement;
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noreferrer');
    expect(link.querySelector('img')!.getAttribute('src')).toBe('/api/captures/3/image?v=20480');
  });

  it('marks the fields that differ and shows both detected and corrected values', async () => {
    await render([entry(3, [EDITED])]);
    const card = cards()[0]!;
    const detected = rowOf(card, 11, 'detected');
    const final = rowOf(card, 11, 'final');

    expect(cell(detected, 'price').textContent).toBe('$123.45');
    expect(cell(final, 'price').textContent).toBe('$125.50');
    expect(cell(detected, 'fee').textContent).toBe('—');
    expect(cell(final, 'fee').textContent).toBe('$1.00');

    expect(cell(detected, 'price').dataset.changed).toBe('true');
    expect(cell(final, 'price').dataset.changed).toBe('true');
    for (const field of ['side', 'shares', 'filledOn', 'fee']) {
      expect(cell(detected, field).dataset.changed).toBeUndefined();
      expect(cell(final, field).dataset.changed).toBeUndefined();
    }
    expect(cell(final, 'side').textContent).toBe('Buy');
    expect(cell(final, 'shares').textContent).toBe('10');
    expect(cell(final, 'filledOn').textContent).toBe('2026-11-10');
    expect(card.textContent).toContain('Edited');
  });

  it('one card with a fill vision missed, a feeless one, one with a typed fee and a rejected one', async () => {
    const missed: VisionReviewFillDto = {
      id: 16,
      outcome: 'confirmed',
      edited: true,
      feeOverridden: false,
      detected: { side: null, shares: null, price: null, filledOn: null, fee: 100 },
      final: READ,
    };
    await render([entry(3, [missed, FEELESS, TYPED_FEE, REJECTED])]);
    const card = cards()[0]!;
    const both = (fillId: number) => [rowOf(card, fillId, 'detected'), rowOf(card, fillId, 'final')] as const;

    // missed by vision: em dashes, and every such field but the date marked changed
    const [missedRead, missedFinal] = both(16);
    for (const field of ['side', 'shares', 'price', 'filledOn']) expect(cell(missedRead, field).textContent).toBe('—');
    for (const field of ['side', 'shares', 'price']) {
      expect(cell(missedRead, field).dataset.changed).toBe('true');
      expect(cell(missedFinal, field).dataset.changed).toBe('true');
    }
    expect(cell(missedRead, 'filledOn').dataset.changed).toBeUndefined();
    expect(cell(missedFinal, 'filledOn').dataset.changed).toBeUndefined();
    expect(cell(missedRead, 'fee').textContent).toBe('$1.00');
    expect(cell(missedFinal, 'side').textContent).toBe('Buy');
    expect(cell(missedFinal, 'shares').textContent).toBe('10');
    expect(cell(missedFinal, 'price').textContent).toBe('$123.45');
    expect(cell(missedFinal, 'filledOn').textContent).toBe('2026-11-10');
    expect(cell(missedRead, 'fee').dataset.changed).toBeUndefined();
    expect(cell(missedFinal, 'fee').dataset.changed).toBeUndefined();

    // unedited and feeless: as read, the derived fee tagged auto, nothing highlighted
    const [feelessRead, feelessFinal] = both(14);
    expect([feelessRead.querySelector('[data-changed]'), feelessFinal.querySelector('[data-changed]')]).toEqual([null, null]);
    expect(feelessRead.textContent).toContain('As read');
    expect(feelessRead.textContent).not.toContain('Edited');
    expect(cell(feelessRead, 'fee').textContent).toBe('—');
    expect(cell(feelessFinal, 'fee').textContent).toBe('$1.00');
    expect(feelessFinal.querySelector('[data-auto-fee]')).toBeTruthy();
    expect(feelessRead.querySelector('[data-auto-fee]')).toBeNull();

    // a typed fee is changed, and is not called auto
    const [typedRead, typedFinal] = both(15);
    expect(cell(typedRead, 'fee').dataset.changed).toBe('true');
    expect(cell(typedFinal, 'fee').dataset.changed).toBe('true');
    expect([typedRead.querySelector('[data-auto-fee]'), typedFinal.querySelector('[data-auto-fee]')]).toEqual([null, null]);

    // rejected: no final values
    const [rejectedRead, rejectedFinal] = both(13);
    for (const field of ['side', 'shares', 'filledOn', 'price', 'fee']) expect(cell(rejectedFinal, field).textContent).toBe('—');
    expect(cell(rejectedRead, 'price').textContent).toBe('$123.45');
    expect([rejectedRead.querySelector('[data-changed]'), rejectedFinal.querySelector('[data-changed]')]).toEqual([null, null]);
    expect(rejectedRead.textContent).toContain('Rejected');
  });

  it('renders the empty note when nothing is archived', async () => {
    await render([]);
    expect(cards().length).toBe(0);
    expect(container.textContent).toContain(
      'No screenshots kept for review yet. You are asked whether to keep one when you confirm a fill you edited, or reject one.',
    );
  });

  it('the first Delete click only arms the confirmation and calls nothing; Cancel backs out', async () => {
    await render([entry(3, [EDITED])]);

    await act(async () => {
      button('Delete', cards()[0]!).click();
    });
    await flush();

    expect(calls.length).toBe(0);
    expect(cards().length).toBe(1);
    expect(cards()[0]!.textContent).toContain('This cannot be undone');
    expect(button('Delete for real', cards()[0]!)).toBeTruthy();

    await act(async () => {
      button('Cancel', cards()[0]!).click();
    });
    await flush();

    expect(calls.length).toBe(0);
    expect(cards().length).toBe(1);
    expect(cards()[0]!.textContent).not.toContain('This cannot be undone');
    expect(Array.from(cards()[0]!.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Use as test sample', 'Delete']);
  });

  it('a test sample marked in the popup closes it and the page reads its list again, so the badge shows', async () => {
    const reads = {
      marked: false,
      reads: [{ id: 11, disposition: 'row', outcome: 'confirmed', sampleExpected: false, side: 'buy', ticker: 'AAPL', shares: 10, price: '1234500', filledOn: '2026-11-10', fee: null, orderType: null, orderPrice: null, orderedShares: null, orderTime: null, final: null }],
    };
    let marked = false;
    let listReads = 0;
    calls = installFetchStub([SUMMARY_ROUTE, { url: '/api/vision-reviews/3/sample-reads', json: reads }, { method: 'POST', url: '/api/vision-reviews/3/sample', json: { ok: true } }]);
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/api/vision-reviews?strategy=')) {
        listReads += 1;
        const entries: VisionReviewEntryDto[] = [{ ...entry(3, [EDITED]), sampleMarked: marked }];
        return Promise.resolve(new Response(JSON.stringify({ entries }), { status: 200, headers: { 'content-type': 'application/json' } }));
      }
      if (String(input).endsWith('/sample') && init?.method === 'POST') marked = true;
      return stubbed(input, init);
    }) as typeof fetch;
    await act(async () => {
      root.render(d(VisionReviewPage, MR_VISION_REVIEW));
    });
    await flush();
    const press = async (text: string) => {
      await act(async () => {
        button(text, document).click();
      });
      await flush();
    };
    expect(container.querySelector('[data-testid="sample-badge"]')).toBeNull();
    expect(document.querySelector('[role=dialog]')).toBeNull();

    await press('Use as test sample');
    expect(document.querySelector('[role=dialog]')!.textContent).toContain('go into the code repository');
    await press('Mark as sample');

    expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([{ reads: [11] }]);
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(listReads).toBe(2);
    expect(container.querySelector('[data-testid="sample-badge"]')!.textContent).toBe('Test sample');
  });
});
