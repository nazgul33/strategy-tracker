import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VisionReviewEntryDto } from '../api.types';
import { lookup } from '../i18n/catalog';
import { installFetchStub, restoreFetch, type FetchCalls, type Route } from '../testing/fetchStub';
import { EDITED, entry, REJECTED, SUMMARY_ROUTE, UNEDITED } from '../testing/visionReview';
import { flush } from '../testing/flush';
import { holdNext } from '../testing/holdFetch';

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

const worded = (code: string) => lookup('en', 'visionReviewErr.server', { code });

describe('VisionReviewPage deletes and reloads', () => {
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

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  const two = () => [entry(3, [EDITED], 'AAPL'), entry(5, [REJECTED], 'SOXL')];
  const only5 = () => [entry(5, [REJECTED], 'SOXL')];
  const DELETE_OK = (id: number): Route => ({ method: 'DELETE', url: `/api/vision-reviews/${id}`, json: { ok: true } });
  const DELETE_FAILS = (id: number, status = 500, error = 'boom'): Route => ({
    method: 'DELETE',
    url: `/api/vision-reviews/${id}`,
    status,
    json: { error },
  });

  // A list route whose status and body can change mid-test, and which counts its GETs
  // (the stub records non-GET calls only).
  function listRoute(entries: VisionReviewEntryDto[] = two()) {
    const state = { entries, status: 200, error: '', gets: 0 };
    const route: Route = {
      url: '/api/vision-reviews',
      get status() {
        return state.status;
      },
      get json() {
        state.gets += 1;
        return state.error ? { error: state.error } : { entries: state.entries };
      },
    };
    const fail = (error: string) => Object.assign(state, { status: 500, error });
    const recover = () => Object.assign(state, { status: 200, error: '' });
    return { state, route, fail, recover };
  }

  async function render(routes: Route[]): Promise<FetchCalls> {
    const calls = installFetchStub([SUMMARY_ROUTE, ...routes]);
    await act(async () => {
      root.render(d(VisionReviewPage, MR_VISION_REVIEW));
    });
    await flush();
    return calls;
  }

  const button = (text: string, within: ParentNode = container) => {
    const b = Array.from(within.querySelectorAll('button')).find((x) => x.textContent === text);
    if (!b) throw new Error(`button ${text} not found`);
    return b as HTMLButtonElement;
  };
  const cards = () => Array.from(container.querySelectorAll('[data-capture]'));
  const cardOf = (id: number) => container.querySelector(`[data-capture="${id}"]`);
  const buttonsOf = (card: number) => Array.from(cards()[card]!.querySelectorAll('button')).map((b) => b.textContent);
  const alerts = () => Array.from(container.querySelectorAll('[role=alert]'));
  const dismissButton = () => container.querySelector('button[aria-label="Dismiss"]') as HTMLButtonElement | null;
  /** The one alert on the page, with its words; `card` is the capture it sits in, null for page level. */
  const expectAlert = (card: number | null, code: string) => {
    const found = alerts();
    expect(found.length).toBe(1);
    expect(cards().find((c) => c.contains(found[0]!))?.getAttribute('data-capture') ?? null).toBe(card === null ? null : String(card));
    expect(found[0]!.textContent).toBe(worded(code));
  };
  const click = async (text: string, card = 0) => {
    await act(async () => {
      button(text, cards()[card]!).click();
    });
    await flush();
  };
  const clickPage = async (text: string) => {
    await act(async () => {
      button(text).click();
    });
    await flush();
  };
  async function deleteCard(card: number) {
    await click('Delete', card);
    await click('Delete for real', card);
  }
  // Keeps the DELETE for `id` pending until the returned release is called.
  function holdDelete(id: number): () => Promise<void> {
    const held = holdNext('DELETE', `/api/vision-reviews/${id}`);
    return async () => {
      held.release();
      await flush();
    };
  }

  it('arming and deleting one card leaves its sibling untouched', async () => {
    const list = listRoute();
    const calls = await render([DELETE_OK(3), list.route]);

    await click('Delete');
    expect(buttonsOf(1)).toEqual(['Use as test sample', 'Delete']);
    expect(cards()[1]!.textContent).not.toContain('This cannot be undone');

    list.state.entries = only5();
    await click('Delete for real');

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['DELETE /api/vision-reviews/3']);
    expect(cards().length).toBe(1);
    expect(cards()[0]!.getAttribute('data-capture')).toBe('5');
    expect(cards()[0]!.querySelector('[data-fill="13"]')).toBeTruthy();
    expect(buttonsOf(0)).toEqual(['Use as test sample', 'Delete']);
  });

  it("shows a failed delete inside its armed card; Cancel on another card leaves it, Cancel on its own clears it", async () => {
    await render([DELETE_FAILS(3), listRoute().route]);
    await deleteCard(0);
    expectAlert(3, 'boom');
    expect(button('Delete for real', cards()[0]!)).toBeTruthy();

    await click('Delete', 1);
    await click('Cancel', 1);
    expectAlert(3, 'boom');
    expect(button('Delete for real', cards()[0]!)).toBeTruthy();

    await click('Cancel');
    expect(alerts().length).toBe(0);
    expect(buttonsOf(0)).toEqual(['Use as test sample', 'Delete']);
  });

  it('a reload that fails after a delete shows next to that entry, and at page level once Cancel closes it', async () => {
    const list = listRoute();
    await render([DELETE_OK(3), list.route]);
    list.fail('list-down');
    await deleteCard(0);
    expectAlert(3, 'list-down');

    await click('Cancel');
    expectAlert(null, 'list-down');
    expect(buttonsOf(0)).toEqual(['Use as test sample', 'Delete']);
  });

  it('a list error from an earlier delete is not shown inside the next card while its delete is in flight', async () => {
    const list = listRoute();
    await render([DELETE_OK(3), DELETE_OK(5), list.route]);
    list.fail('list-down');
    await deleteCard(0);

    const release = holdDelete(5);
    await deleteCard(1);
    expect(cards()[1]!.querySelector('[role=alert]')).toBeNull();
    expectAlert(null, 'list-down');
    await release();
  });

  it('while a delete is in flight no other card can be deleted and the list cannot be reloaded', async () => {
    await render([DELETE_OK(3), DELETE_OK(5), listRoute().route]);
    expect(button('Reload').disabled).toBe(false);
    const release = holdDelete(3);
    await click('Delete', 0);
    await click('Delete', 1);
    await click('Delete for real', 0);

    expect(button('Delete for real', cards()[1]!).disabled).toBe(true);
    expect(button('Reload').disabled).toBe(true);
    await release();
    expect(button('Reload').disabled).toBe(false);
  });

  it('a failed delete whose entry is gone from the reloaded list shows at page level until dismissed', async () => {
    const list = listRoute();
    await render([DELETE_FAILS(3), list.route]);
    list.state.entries = only5();
    await deleteCard(0);

    expect(cards().length).toBe(1);
    expectAlert(null, 'boom');
    await act(async () => {
      dismissButton()!.click();
    });
    expect(alerts().length).toBe(0);
    expect(dismissButton()).toBeNull();
  });

  it("failed deletes keep one error each, also while the next is in flight, and a not-found on a third clears neither", async () => {
    const list = listRoute([...two(), entry(7, [UNEDITED], 'TQQQ')]);
    await render([DELETE_FAILS(3), DELETE_FAILS(5), DELETE_FAILS(7, 404, 'not-found'), list.route]);
    await deleteCard(0);
    expectAlert(3, 'boom');
    const release = holdDelete(5);
    await deleteCard(1);
    expectAlert(3, 'boom');
    await release();
    list.state.entries = two();
    await deleteCard(2);

    expect(cards().length).toBe(2);
    expect(cardOf(7)).toBeNull();
    const found = alerts();
    expect(found.length).toBe(2);
    expect(cardOf(3)!.contains(found[0]!)).toBe(true);
    expect(cardOf(5)!.contains(found[1]!)).toBe(true);
    expect(found.every((a) => a.textContent === worded('boom'))).toBe(true);
  });

  it('not-found on delete reads as already deleted: no error, and the list reloads', async () => {
    const list = listRoute();
    await render([DELETE_FAILS(3, 404, 'not-found'), list.route]);
    expect(list.state.gets).toBe(1);
    list.state.entries = only5();
    await deleteCard(0);

    expect(alerts().length).toBe(0);
    expect(cards().length).toBe(1);
    expect(cards()[0]!.getAttribute('data-capture')).toBe('5');
    expect(list.state.gets).toBe(2);
  });

  it('a list error can be dismissed, comes back on the next failed Reload and goes once a Reload succeeds', async () => {
    const list = listRoute();
    list.fail('list-down');
    await render([list.route]);
    expectAlert(null, 'list-down');
    expect(cards().length).toBe(0);

    await act(async () => {
      dismissButton()!.click();
    });
    expect(alerts().length).toBe(0);
    await clickPage('Reload');
    expectAlert(null, 'list-down');

    list.recover();
    await clickPage('Reload');
    expect(list.state.gets).toBe(3);
    expect(alerts().length).toBe(0);
    expect(cards().length).toBe(2);
  });

  it('Reload reads the summary and the list again, is busy meanwhile, and no delete can start until it answers', async () => {
    await render([DELETE_OK(3), listRoute().route]);
    const asked: string[] = [];
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      asked.push(String(input));
      return stubbed(input, init);
    }) as typeof fetch;
    await click('Delete');
    expect(button('Delete for real').disabled).toBe(false);

    const held = holdNext('GET', '/api/vision-reviews?strategy=mr');
    await clickPage('Reload');
    expect(button('…').disabled).toBe(true);
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Reload')).toBe(false);
    expect(button('Delete for real').disabled).toBe(true);

    held.release();
    await flush();
    expect(button('Reload').disabled).toBe(false);
    expect(button('Delete for real').disabled).toBe(false);
    expect(asked.filter((u) => u.includes('/summary?strategy=mr'))).toHaveLength(1);
    expect(asked.filter((u) => u.endsWith('/api/vision-reviews?strategy=mr'))).toHaveLength(1);
  });
});
