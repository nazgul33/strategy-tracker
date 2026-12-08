// IbFillDialog: a write that would end the cycle asks first (409 `ib-cycle-ends`) and is repeated with the flag on Accept.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { IB_FILLS } from '../../testing/ibEntries';
import { CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT, CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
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
const routes = { post, put, del };
type Route = keyof typeof routes;

describe('IbFillDialog cycle end', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbFillDialog, {
          runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onClose: () => (closed += 1), onSaved: () => (saved += 1), ...props,
        }),
      ),
    );
    await h.flush();
  };
  const warning = () => document.querySelector('[data-testid="ibCycleEnd"]');
  const refuse = (route: Route) => {
    routes[route].status = 409;
    routes[route].json = CYCLE_ENDS_BODY;
  };
  const allow = (route: Route) => {
    routes[route].status = route === 'post' ? 201 : 204;
    routes[route].json = route === 'post' ? { id: 13 } : undefined;
  };
  const press = async (route: Route) => {
    if (route === 'post') {
      await h.type('ibFillSharesInput', '3');
      await h.type('ibFillPriceInput', '71.80');
      await h.submit();
    } else if (route === 'put') {
      await h.click('Save');
    } else {
      await h.click('Delete for real');
    }
  };
  const props = (route: Route) => (route === 'post' ? {} : route === 'put' ? { fill: IB_FILLS[0] } : { fill: IB_FILLS[1], startOnDelete: true });

  beforeEach(() => {
    for (const route of ['post', 'put', 'del'] as const) allow(route);
    closed = 0;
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

  for (const route of ['post', 'put', 'del'] as const) {
    const what = { post: 'an add', put: 'an edit', del: 'a delete' }[route];

    it(`${what}: a 409 ib-cycle-ends shows the dialog and Accept sends the request again with acceptCycleEnd`, async () => {
      await mount(props(route));
      refuse(route);
      await press(route);
      expect(calls).toHaveLength(1);
      expect((calls[0]!.body as Record<string, unknown>).acceptCycleEnd).toBeUndefined();
      expect(document.body.textContent).toContain(CYCLE_END_TEXT.title);
      expect(warning()!.textContent).toContain(CYCLE_END_TEXT.days[0]!);
      expect([saved, closed]).toEqual([0, 0]);
      allow(route);
      await h.click('Accept');
      expect(calls).toHaveLength(2);
      expect(calls[1]!.method).toBe({ post: 'POST', put: 'PUT', del: 'DELETE' }[route]);
      expect(calls[1]!.url).toBe(calls[0]!.url);
      expect((calls[1]!.body as Record<string, unknown>).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
      expect(warning()).toBeNull();
      expect([saved, closed]).toEqual([1, 1]);
    });

    it(`${what}: Cancel at the warning writes nothing and leaves the dialog as it was`, async () => {
      await mount(props(route));
      refuse(route);
      await press(route);
      await h.click('Cancel', warning()!);
      expect(calls).toHaveLength(1);
      expect(warning()).toBeNull();
      expect([saved, closed]).toEqual([0, 0]);
      expect(document.querySelector('[data-testid="error"]')).toBeNull();
      if (route === 'post') expect(h.value('ibFillSharesInput')).toBe('3');
      else expect(document.body.textContent).toContain(route === 'put' ? 'Edit fill' : 'Delete for real');
    });

    it(`${what}: a 422 ib-cycle-end-blocked is worded with its days and the dialog stays open`, async () => {
      routes[route].status = 422;
      routes[route].json = CYCLE_END_BLOCKED_BODY;
      await mount(props(route));
      await press(route);
      expect(document.querySelector('[data-testid="error"]')!.textContent).toBe(CYCLE_END_BLOCKED_TEXT);
      expect(warning()).toBeNull();
      expect(calls).toHaveLength(1);
      expect([saved, closed]).toEqual([0, 0]);
    });
  }

  it('once accepted, acceptCycleEnd goes with a retry that follows a later refusal (and an early loss can be accepted next to it)', async () => {
    await mount(props('post'));
    refuse('post');
    await press('post');
    post.json = { error: 'ib-early-sale-lost', dates: ['2026-12-09'] };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(warning()).toBeNull();
    expect([saved, closed]).toEqual([0, 0]);
    allow('post');
    await h.submit();
    expect(calls).toHaveLength(3);
    expect((calls[2]!.body as Record<string, unknown>).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect([saved, closed]).toEqual([1, 1]);
  });

  const acceptThenLoseEarlySale = async (route: 'post' | 'put') => {
    await mount(props(route));
    refuse(route);
    await press(route);
    routes[route].status = 409;
    routes[route].json = { error: 'ib-early-sale-lost', dates: ['2026-12-09'] };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect((calls[1]!.body as Record<string, unknown>).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(warning()).toBeNull();
    refuse(route);
  };

  it('the acceptance belongs to that request: a changed form asks again, for an add and for an edit', async () => {
    for (const route of ['post', 'put'] as const) {
      calls.reset();
      await act(async () => root.render(null));
      await acceptThenLoseEarlySale(route);
      await h.type('ibFillSharesInput', '4');
      await h.submit();
      expect(calls).toHaveLength(3);
      expect((calls[2]!.body as Record<string, unknown>).acceptCycleEnd).toBeUndefined();
      expect(warning()).not.toBeNull();
      expect([saved, closed]).toEqual([0, 0]);
      await h.click('Cancel', warning()!);
    }
  });

  it('the acceptance of a save is not carried into the delete step', async () => {
    await acceptThenLoseEarlySale('put');
    await h.clickId('ibFillDeleteBtn');
    refuse('del');
    await h.click('Delete for real');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.method).toBe('DELETE');
    expect((calls[2]!.body as Record<string, unknown>).acceptCycleEnd).toBeUndefined();
    expect(warning()).not.toBeNull();
    expect([saved, closed]).toEqual([0, 0]);
  });

  it('an accepted delete repeated unchanged after an early-loss refusal keeps its flag', async () => {
    await mount(props('del'));
    refuse('del');
    await press('del');
    del.json = { error: 'ib-early-sale-lost', dates: ['2026-12-09'] };
    await h.click('Accept');
    allow('del');
    await h.click('Delete for real');
    expect(calls).toHaveLength(3);
    expect((calls[2]!.body as Record<string, unknown>).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect([saved, closed]).toEqual([1, 1]);
  });

  it('an acceptance is taken back when the accepted request fails for another reason', async () => {
    await mount(props('post'));
    refuse('post');
    await press('post');
    post.status = 422;
    post.json = CYCLE_END_BLOCKED_BODY;
    await h.click('Accept');
    expect(document.querySelector('[data-testid="error"]')!.textContent).toBe(CYCLE_END_BLOCKED_TEXT);
    refuse('post');
    await h.submit();
    expect((calls[2]!.body as Record<string, unknown>).acceptCycleEnd).toBeUndefined();
    expect(warning()).not.toBeNull();
  });
});
