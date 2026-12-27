// IbFillDialog: worded server errors. The dialog stays open on every failure. The client checks are in ibFillChecks.test.ts.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { goOffline } from '../../testing/offline';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillDialog } = await import('./IbFillDialog');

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

describe('IbFillDialog errors', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let saved = 0;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onClose: () => {}, onSaved: () => (saved += 1), ...props }),
      ),
    );
    await h.flush();
  };
  const fillForm = async (shares = '3', price = '71.80') => {
    await h.type('ibFillSharesInput', shares);
    await h.type('ibFillPriceInput', price);
  };

  beforeEach(() => {
    for (const r of [post, put, del]) {
      r.status = r === post ? 201 : 204;
      r.json = r === post ? { id: 13 } : undefined;
    }
    saved = 0;
    calls = installFetchStub([post, put, del]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('blocks the request for an unreadable price', async () => {
    await mount();
    await fillForm('3', 'abc');
    await h.submitForm();
    expect(calls).toHaveLength(0);
    expect(h.errorText()).toBe(lookup('en', 'manualInvalidPrice'));
    expect(saved).toBe(0);
  });

  const SERVER: [string, 'post' | 'put' | 'del', number, string, string][] = [
    ['ib-negative-shares', 'put', 422, 'ib-negative-shares', 'This change would leave the run with fewer than 0 shares. Check the sells that come after it.'],
    ['ib-negative-cash', 'post', 422, 'ib-negative-cash', 'This change would leave the cycle with less than $0 in cash. Check the buys that come after it.'],
  ];
  const routes = { post, put, del };
  for (const [name, route, status, code, text] of SERVER) {
    it(`words ${name} and keeps the dialog open with the typed values`, async () => {
      routes[route].status = status;
      routes[route].json = { error: code };
      await mount(route === 'post' ? {} : { fill: IB_FILLS[0] });
      if (route === 'post') {
        await fillForm();
        await h.submit();
      } else {
        await h.click('Save');
      }
      expect(h.errorText()).toBe(text);
      expect(h.dialogOpen()).toBe(true);
      expect(h.value('ibFillSharesInput')).toBe('3');
      expect(saved).toBe(0);
    });
  }

  it('words a delete refusal and stays on the confirm step', async () => {
    del.status = 422;
    del.json = { error: 'ib-cycle-closed' };
    await mount({ fill: IB_FILLS[1], startOnDelete: true });
    await h.click('Delete for real');
    expect(h.errorText()).toBe('This belongs to a cycle that has ended. An ended cycle cannot be changed.');
    expect(h.findButton('Delete for real')).toBeDefined();
    expect(saved).toBe(0);
  });

  it('words an unreachable server and an unknown error code', async () => {
    post.status = 404;
    post.json = { error: 'not found' };
    await mount();
    await fillForm();
    await h.submit();
    expect(h.errorText()).toBe('The request failed (not found).');

    goOffline('POST', '/fills');
    await h.submit();
    expect(h.errorText()).toBe('Could not reach the server. Check the connection and try again.');
    expect(h.dialogOpen()).toBe(true);
  });

  it('words fill-date-in-future, keeps the typed values and can retry after it', async () => {
    post.status = 422;
    post.json = { error: 'fill-date-in-future' };
    await mount();
    await fillForm();
    await h.submit();
    expect(h.errorText()).toBe('The trade date is after today (New York time).');
    expect(h.dialogOpen()).toBe(true);
    expect(h.value('ibFillSharesInput')).toBe('3');
    expect(saved).toBe(0);
    post.status = 201;
    post.json = { id: 13 };
    await h.submit();
    expect(saved).toBe(1);
    expect(h.errorText()).toBeNull();
  });
});
