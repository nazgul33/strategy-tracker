// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { setInputValue } from '../testing/dom';
import { serverToday } from '../testing/serverToday';
import type { FetchCalls } from '../testing/fetchStub';
import { CLOSED_ROW, RUN, runDetailHelpers, runDetailRoutes } from '../testing/runDetail';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RunDetailPage } = await import('./RunDetail');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

let calls: FetchCalls;
let runBody: Record<string, unknown> = RUN;

function stubFetch() {
  runBody = RUN;
  calls = installFetchStub(runDetailRoutes(() => runBody));
}

const { flush } = runDetailHelpers({ act, calls: () => calls });

describe('RunDetailPage add-fill button', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    stubFetch();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('keeps the tab bar data-only and puts Add fill in the header actions row', () => {
    // Header actions row is `gap-2 items-center`; the tab row is `gap-1`.
    const tabRow = document.querySelector('div.flex.flex-wrap.gap-1');
    expect(tabRow).not.toBeNull();
    expect([...tabRow!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Orders',
      'Pending',
      'Fills',
      'History',
      'Alerts',
    ]);
    const btns = Array.from(document.querySelectorAll('[data-testid="tabManual"]'));
    expect(btns.length).toBe(1);
    expect(btns[0]!.textContent).toBe('Add fill');
    // No inline manual form any more: the Shares input only exists inside the dialog.
    expect(document.querySelector('[data-testid="manualSideSelect"]')).toBeNull();
  });

  it('opens the shared fill dialog with side selectable, defaulting to buy', async () => {
    await act(async () => {
      (document.querySelector('[data-testid="tabManual"]') as HTMLElement).click();
    });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    const side = document.querySelector('[data-testid="manualSideSelect"]') as HTMLSelectElement | null;
    expect(side).not.toBeNull();
    expect(side!.disabled).toBe(false);
    expect(side!.value).toBe('buy');
  });

  it("the fill dialog's date defaults to the server's date from the run response", async () => {
    // A date no machine clock can show, so a default taken from the browser fails the test.
    const today = serverToday();
    runBody = { ...RUN, today };
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();
    await act(async () => {
      (document.querySelector('[data-testid="tabManual"]') as HTMLElement).click();
    });
    await flush();
    expect((document.querySelector('[data-testid="manualDateInput"]') as HTMLInputElement).value).toBe(today);
  });

  it("opening the fill dialog re-reads the run, so a page left open past midnight gets the server's new date", async () => {
    const before = serverToday(2);
    const after = serverToday(1);
    runBody = { ...RUN, today: before };
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();

    runBody = { ...RUN, today: after };
    await act(async () => {
      (document.querySelector('[data-testid="tabManual"]') as HTMLElement).click();
    });
    await flush();
    expect((document.querySelector('[data-testid="manualDateInput"]') as HTMLInputElement).value).toBe(after);
  });

  describe('while the run is re-read', () => {
    let runGets = 0;
    let release: () => void = () => {};
    let fail = false;

    // Holds back the next read of the run page until `release()`, counting every one.
    function gateRunReads() {
      runGets = 0;
      fail = false;
      const stubbed = globalThis.fetch;
      const gate = new Promise<void>((resolve) => (release = resolve));
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/api/runs/1') && (init?.method ?? 'GET') === 'GET') {
          runGets += 1;
          await gate;
          if (fail) return new Response('{}', { status: 500 });
        }
        return stubbed(input, init);
      }) as typeof fetch;
    }

    const add = () => document.querySelector('[data-testid="tabManual"]') as HTMLButtonElement;
    const click = () => act(async () => void add().click());
    const dialogs = () => document.querySelectorAll('[role="dialog"]').length;

    it('disables Add fill, ignores a second click, and opens one dialog when the read is done', async () => {
      gateRunReads();
      await click();
      expect(add().disabled).toBe(true);
      await click();
      expect(runGets).toBe(1);
      expect(dialogs()).toBe(0);

      await act(async () => release());
      await flush();
      expect(dialogs()).toBe(1);
      expect(add().disabled).toBe(false);
    });

    it('opens the dialog with the date it has when the read fails, and enables the button again', async () => {
      gateRunReads();
      fail = true;
      await click();
      await act(async () => release());
      await flush();
      expect(dialogs()).toBe(1);
      expect((document.querySelector('[data-testid="manualDateInput"]') as HTMLInputElement).value).toBe(RUN.today);
      expect(add().disabled).toBe(false);
    });
  });

  it("the fill dialog offers the run's held buckets when the side is sell", async () => {
    runBody = {
      ...RUN,
      state: {
        ...RUN.state,
        buckets: [{ index: 1, state: 'held', shares: 20, buyPrice: '4700000', buyFeeCents: 0, filledOn: '2026-11-02' }],
      },
    };
    // The page already loaded the empty RUN in beforeEach: remount to fetch this body.
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();
    await act(async () => {
      (document.querySelector('[data-testid="tabManual"]') as HTMLElement).click();
    });
    const side = document.querySelector('[data-testid="manualSideSelect"]') as HTMLSelectElement;
    await act(async () => {
      side.value = 'sell';
      side.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const bucket = document.querySelector('[data-testid="manualBucketSelect"]') as HTMLSelectElement;
    expect(Array.from(bucket.options).map((o) => o.textContent)).toEqual([
      'Automatic',
      'Bucket 2 · 20 sh · Bought $470.00 on 2026-11-02',
    ]);
  });

  it('the buy dialog offers held buckets that were not partly sold, and the empty ones', async () => {
    const held = (index: number, shares: number) => ({ index, state: 'held', shares, buyPrice: '4700000', buyFeeCents: 0, filledOn: '2026-11-02' });
    const empty = (index: number) => ({ index, state: 'empty', shares: 0, buyPrice: null, buyFeeCents: 0, filledOn: null });
    runBody = {
      ...RUN,
      state: {
        ...RUN.state,
        buckets: [held(0, 20), held(1, 10), empty(2), empty(3)],
        closed: [{ ...CLOSED_ROW, index: 1, openedOn: '2026-11-02' }],
      },
    };
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();
    await act(async () => {
      (document.querySelector('[data-testid="tabManual"]') as HTMLElement).click();
    });
    const bucket = document.querySelector('[data-testid="manualBucketSelect"]') as HTMLSelectElement;
    expect(Array.from(bucket.options).map((o) => o.textContent)).toEqual([
      'Automatic',
      'Add to bucket 1 · 20 sh · Bought $470.00 on 2026-11-02',
      'Start bucket 3',
      'Start bucket 4',
    ]);
  });

  it('a 409 bucket-changed on the add-fill popup re-reads the run while the dialog stays open on the current buckets', async () => {
    const held = (index: number, shares: number) => ({ index, state: 'held', shares, buyPrice: '4700000', buyFeeCents: 0, filledOn: '2026-11-02' });
    const empty = (index: number) => ({ index, state: 'empty', shares: 0, buyPrice: null, buyFeeCents: 0, filledOn: null });
    runBody = { ...RUN, state: { ...RUN.state, buckets: [empty(0), empty(1)] } };
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();
    await act(async () => {
      (document.querySelector('[data-testid="tabManual"]') as HTMLElement).click();
    });
    await flush();

    let runGets = 0;
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (String(input).endsWith('/api/runs/1') && method === 'GET') runGets += 1;
      if (String(input).endsWith('/api/runs/1/fills') && method === 'POST') {
        return new Response(JSON.stringify({ error: 'bucket-changed' }), { status: 409, headers: { 'content-type': 'application/json' } });
      }
      return stubbed(input, init);
    }) as typeof fetch;

    const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
    const bucket = () => byId('manualBucketSelect') as HTMLSelectElement;
    await act(async () => {
      bucket().value = '1';
      bucket().dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      setInputValue(byId('manualSharesInput') as HTMLInputElement, '5');
      setInputValue(byId('manualPriceInput') as HTMLInputElement, '12.5');
    });
    // Another fill takes bucket 2 before the add lands.
    runBody = { ...RUN, state: { ...RUN.state, buckets: [empty(0), held(1, 7)] } };
    const readsBefore = runGets;
    const submit = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Add fill') as HTMLButtonElement;
    await act(async () => submit.click());
    await flush();

    expect(runGets).toBe(readsBefore + 1);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(byId('error').textContent).toBe('Bucket 2 changed since this page was read. Pick the bucket again.');
    expect(bucket().value).toBe('');
    expect(Array.from(bucket().options).map((o) => o.textContent)).toEqual([
      'Automatic',
      'Add to bucket 2 · 7 sh · Bought $470.00 on 2026-11-02',
      'Start bucket 1',
    ]);
  });
});
