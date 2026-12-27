// VrFillDialog: client checks and worded server errors. The dialog stays open on every failure.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { goOffline } from '../../testing/offline';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_FILLS } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrFillDialog } = await import('./VrFillDialog');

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

const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 204, json: undefined as unknown };
const del = { method: 'DELETE' as const, url: '/fills/', status: 204, json: undefined as unknown };
const NEGATIVE = 'This change would leave the run with fewer than 0 shares. Check the sells that come after it.';

describe('VrFillDialog errors', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let saved = 0;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(VrFillDialog, { runId: 5, costPpm: 700, today: '2026-12-09', onClose: () => {}, onSaved: () => (saved += 1), ...props }),
      ),
    );
    await h.flush();
  };
  const fillForm = async (shares = '3', price = '45.15') => {
    await h.type('vrFillSharesInput', shares);
    await h.type('vrFillPriceInput', price);
  };

  beforeEach(() => {
    for (const r of [post, put, del]) {
      r.status = r === post ? 201 : 204;
      r.json = r === post ? { id: 13 } : undefined;
    }
    saved = 0;
    calls = installFetchStub([post, put, del, { url: '/fills', json: VR_FILLS }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('blocks the request for an unreadable price or order price', async () => {
    await mount();
    await fillForm('3', 'abc');
    await h.type('vrFillDateInput', '2026-12-09');
    await h.submitForm();
    expect(calls).toHaveLength(0);
    expect(h.errorText()).toBe(lookup('en', 'manualInvalidPrice'));
    await h.type('vrFillPriceInput', '45.15');
    await h.type('vrFillOrderPriceInput', 'abc');
    await h.submitForm();
    expect(calls).toHaveLength(0);
    expect(h.errorText()).toBe(lookup('en', 'vrErr.invalid-order-price'));
    expect(saved).toBe(0);
  });

  it('words fill-date-in-future, keeps the typed values, and can retry', async () => {
    post.status = 422;
    post.json = { error: 'fill-date-in-future' };
    await mount();
    await fillForm();
    await h.submit();
    expect(h.errorText()).toBe('The trade date is after today (New York time).');
    expect(h.dialogOpen()).toBe(true);
    expect(h.value('vrFillSharesInput')).toBe('3');
    expect(saved).toBe(0);
    post.status = 201;
    post.json = { id: 13 };
    await h.submit();
    expect(saved).toBe(1);
    expect(h.errorText()).toBeNull();
  });

  it.each([
    ['add', 409, 'split-held', lookup('en', 'splitErr.split-held')],
    ['add', 404, 'not found', 'The request failed (not found).'],
    ['edit', 422, 'vr-negative-shares', NEGATIVE],
    ['edit', 409, 'split-answered', lookup('en', 'splitErr.split-answered')],
    ['delete', 422, 'vr-negative-shares', NEGATIVE],
  ] as const)('%s refused as %i %s is worded and the dialog stays on its step', async (action, status, error, text) => {
    Object.assign({ add: post, edit: put, delete: del }[action], { status, json: { error } });
    if (action === 'add') {
      await mount();
      await fillForm();
      await h.submit();
    } else {
      await mount({ fill: VR_FILLS[0], startOnDelete: action === 'delete' });
      await h.click(action === 'edit' ? 'Save' : 'Delete for real');
    }
    expect(h.errorText()).toBe(text);
    expect(h.dialogOpen()).toBe(true);
    expect(h.findButton('Delete for real') !== undefined).toBe(action === 'delete');
    expect(saved).toBe(0);
  });

  it('words an unreachable server', async () => {
    await mount();
    await fillForm();
    goOffline('POST', '/fills');
    await h.submit();
    expect(h.errorText()).toBe('Could not reach the server. Check the connection and try again.');
    expect(h.dialogOpen()).toBe(true);
  });
});
