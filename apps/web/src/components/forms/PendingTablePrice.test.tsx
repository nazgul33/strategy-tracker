import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { PENDING_ROW as ROW } from '../../testing/pendingRow';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see PendingTable.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PendingTable } = await import('./PendingTable');
const { lookup } = await import('../../i18n/catalog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('PendingTable comma-grouped price', () => {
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

  async function typePriceAndConfirm(price: string) {
    const calls = installFetchStub([
      { method: 'POST', url: '/api/pending', json: { ok: true } },
      { url: '/api/pending', json: [ROW] },
    ]);
    await act(async () => {
      root.render(d(PendingTable, { runId: 7 }));
    });
    await flush();
    const input = container.querySelector('input[aria-label="Price"]') as HTMLInputElement;
    await act(async () => setInputValue(input, price));
    const confirm = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Confirm')!;
    await act(async () => confirm.click());
    await flush();
    return calls;
  }

  it('a grouped price equal to the detected one confirms with no overrides and no prompt', async () => {
    const calls = await typePriceAndConfirm('12,345.00');
    expect(container.querySelector('[role=dialog]')).toBeNull();
    expect(calls[0]!.body).toEqual({});
  });

  it('a grouped price that differs is posted without its commas', async () => {
    const calls = await typePriceAndConfirm('12,345.50');
    const discard = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === DONT_KEEP)!;
    await act(async () => discard.click());
    await flush();
    expect(calls.length).toBe(1);
    expect(calls[0]!.body).toEqual({ overrides: { price: '12345.50' } });
  });

  it('a malformed grouping is refused and nothing is posted', async () => {
    const calls = await typePriceAndConfirm('12,34.00');
    expect(container.textContent).toContain('Check the values: qty and price must be positive');
    expect(calls.length).toBe(0);
  });
});

describe('PendingTable header', () => {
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

  it('names the thumbnail column for screen readers', async () => {
    installFetchStub([{ url: '/api/pending', json: [ROW] }]);
    await act(async () => {
      root.render(d(PendingTable, { runId: 7 }));
    });
    await flush();
    const th = Array.from(container.querySelectorAll('thead th'))[7]!;
    const label = th.querySelector('.sr-only')!;
    expect(label.textContent).toBe('Screenshot');
    expect(lookup('ko', 'pendingColScreenshot')).toBe('스크린샷');
  });

  // A class-name pin: the test DOM has no layout, so the pinning cannot be measured.
  it('keeps the actions column pinned while the table scrolls', async () => {
    installFetchStub([{ url: '/api/pending', json: [ROW] }]);
    await act(async () => {
      root.render(d(PendingTable, { runId: 7 }));
    });
    await flush();
    const th = Array.from(container.querySelectorAll('thead th')).at(-1)!;
    const td = Array.from(container.querySelectorAll('tbody tr:first-child td')).at(-1)!;
    for (const cell of [th, td]) {
      for (const cls of ['sticky', 'right-0', 'bg-card', 'pl-3']) expect(cell.className).toContain(cls);
    }
  });
});
