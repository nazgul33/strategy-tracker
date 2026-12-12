// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_FILLS } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrFillDialog } = await import('./VrFillDialog');
const { VrCashDialog } = await import('./VrCashDialog');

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

const post = { method: 'POST' as const, url: '/fills', status: 500, json: { error: 'boom' } as unknown };
const cashPost = { method: 'POST' as const, url: '/cash', status: 500, json: { error: 'boom' } as unknown };

describe('Idempotency-Key on VR adds', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let keys: (string | null)[];

  const mountFill = async () => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(d(VrFillDialog, { runId: 5, costPpm: 700, today: '2026-12-09', onClose: () => {}, onSaved: () => {} })),
    );
    await h.flush();
  };
  const mountCash = async () => {
    await act(async () => root.render(null));
    await act(async () => root.render(d(VrCashDialog, { runId: 5, today: '2026-12-09', onClose: () => {}, onSaved: () => {} })));
    await h.flush();
  };

  beforeEach(() => {
    post.status = 500;
    cashPost.status = 500;
    keys = [];
    installFetchStub([post, cashPost, { url: '/fills', json: VR_FILLS }]);
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'POST') keys.push(new Headers(init?.headers).get('idempotency-key'));
      return stub(input, init);
    }) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a retried Add sends the same Idempotency-Key; a new dialog sends a new one', async () => {
    await mountFill();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.submit();
    expect(h.errorText()).not.toBeNull();
    post.status = 201;
    post.json = { id: 13 };
    await h.submit();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(keys[1]).toBe(keys[0]!);

    post.status = 500;
    await mountFill();
    await h.type('vrFillSharesInput', '3');
    await h.type('vrFillPriceInput', '45.15');
    await h.submit();
    expect(keys).toHaveLength(3);
    expect(keys[2]).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(keys[2]).not.toBe(keys[0]!);
  });

  it('a retried cash Add sends the same key; a new dialog sends a new one', async () => {
    await mountCash();
    await h.type('vrCashAmountInput', '100.00');
    await h.submit();
    expect(h.errorText()).not.toBeNull();
    cashPost.status = 201;
    cashPost.json = { id: 30 };
    await h.submit();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(keys[1]).toBe(keys[0]!);

    cashPost.status = 500;
    await mountCash();
    await h.type('vrCashAmountInput', '100.00');
    await h.submit();
    expect(keys).toHaveLength(3);
    expect(keys[2]).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect(keys[2]).not.toBe(keys[0]!);
  });
});
