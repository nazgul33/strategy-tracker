// IbOrdersPanel: "Resend to Telegram" and "Try fetching the current price": when they show, what they send and what they say.
// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { flush } from '../../testing/flush';
import type { IbRunDetailDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { IB_DETAIL, IB_RUN, ibPlan } from '../../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

import { withPlan, resend, reference } from '../../testing/ibOrdersPanel';

describe('IbOrdersPanel buttons', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const render = async (detail: IbRunDetailDto) => {
    await act(async () => root.render(d(IbOrdersPanel, { detail, onChanged: () => (changed += 1) })));
    await flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const findButton = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  const click = async (text: string) => {
    await act(async () => findButton(text)!.click());
    await flush();
  };
  beforeEach(() => {
    changed = 0;
    resend.status = 200;
    resend.json = { logId: 31, sent: true, delivered: true };
    reference.status = 200;
    reference.json = { outcome: 'stored', resent: false };
    calls = installFetchStub([resend, reference]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('Resend posts an empty body and shows the note', async () => {
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect([...calls]).toEqual([{ method: 'POST', url: `/api/ib/runs/${IB_RUN.id}/resend`, body: {} }]);
    expect(byId('ibResendNote')!.textContent).toBe('Sent to Telegram (entry #31).');
  });

  it('a resend asks the page to re-read, a refused one does not', async () => {
    await render({ ...IB_DETAIL, sent: 'differs' });
    await click('Resend to Telegram');
    expect(changed).toBe(1);
    expect(byId('ibResendNote')!.textContent).toContain('#31');
    resend.status = 409;
    resend.json = { error: 'ib-nothing-to-send' };
    await click('Resend to Telegram');
    expect(changed).toBe(1);
  });

  it('Resend answered sent and not delivered shows ib.resendLogged; not sent shows ib.resendNoSend', async () => {
    resend.json = { logId: 31, sent: true, delivered: false };
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect(byId('ibResendNote')!.textContent).toBe('Logged but not delivered to Telegram (entry #31).');
    expect(byId('ibResendNote')!.className).toContain('text-warning');
    resend.json = { logId: 32, sent: false, delivered: false };
    await click('Resend to Telegram');
    expect(byId('ibResendNote')!.textContent).toBe('Nothing was sent to Telegram (entry #32).');
    resend.json = { logId: 33, sent: true, delivered: true };
    await click('Resend to Telegram');
    expect(byId('ibResendNote')!.textContent).toBe('Sent to Telegram (entry #33).');
    expect(byId('ibResendNote')!.className).toContain('text-positive');
  });

  it('shows "Try fetching the current price" only for a provisional, unblocked plan dated today', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    expect(byId('ibFetchRef')!.textContent).toBe('Try fetching the current price');
    await render(IB_DETAIL);
    expect(byId('ibFetchRef')).toBeNull();
    expect(findButton('Resend to Telegram')).toBeDefined();
    await render(withPlan(ibPlan({ provisional: true, blocked: 'unsettled', orders: [], explain: [] })));
    expect(byId('ibFetchRef')).toBeNull();
    await render({ ...withPlan(ibPlan({ provisional: true })), today: '2026-12-07' });
    expect(byId('ibFetchRef')).toBeNull();
  });

  it('hides the button before 04:30 New York, the time of the method\'s reference price, and shows it from 04:30', async () => {
    await render({ ...withPlan(ibPlan({ provisional: true })), nowTime: '04:29' });
    expect(byId('ibFetchRef')).toBeNull();
    expect(byId('ibProvisional')).not.toBeNull();
    await render({ ...withPlan(ibPlan({ provisional: true })), nowTime: '04:30' });
    expect(byId('ibFetchRef')).not.toBeNull();
  });

  it.each([
    ['stored', { outcome: 'stored', resent: false }, 'A pre-market price was stored: the orders are final.', 'text-positive'],
    ['stored and sent', { outcome: 'stored', resent: true, delivered: true }, 'A pre-market price was stored: the orders are final and were sent to Telegram, replacing the earlier ones.', 'text-positive'],
    ['stored and only logged', { outcome: 'stored', resent: true, delivered: false }, 'A pre-market price was stored: the orders are final. They were logged but not delivered to Telegram.', 'text-warning'],
    ['final', { outcome: 'final', resent: false }, 'The orders are final already: a reference price was stored meanwhile.', 'text-positive'],
    ['blocked', { outcome: 'blocked', resent: false }, 'No orders can be sent now, so nothing was fetched.', 'text-warning'],
    ['not-today', { outcome: 'not-today', resent: false }, 'These orders are for a later day; no pre-market price exists for it yet.', 'text-warning'],
    ['too-early', { outcome: 'too-early', resent: false }, 'The pre-market price is taken at 04:30 New York; try again after 04:30.', 'text-warning'],
    ['no-price', { outcome: 'no-price', resent: false }, 'No pre-market price could be fetched. The orders shown are provisional: they are worked out from the last close.', 'text-warning'],
    ['split-held', { outcome: 'split-held', resent: false }, 'The pre-market price moved like a stock split, so the run is paused; answer above.', 'text-warning'],
  ] as const)('a press: busy while it runs, then the note of the outcome %s and onChanged', async (_name, answer, text, tone) => {
    reference.json = answer;
    await render(withPlan(ibPlan({ provisional: true })));
    const held = holdNext('POST', '/reference');
    await act(async () => (byId('ibFetchRef') as HTMLButtonElement).click());
    expect([...container.querySelectorAll('button')].every((b) => b.disabled)).toBe(true);
    held.release();
    await flush();
    expect([...calls]).toEqual([{ method: 'POST', url: `/api/ib/runs/${IB_RUN.id}/reference`, body: {} }]);
    expect(byId('ibFetchRefNote')!.textContent).toBe(text);
    expect(byId('ibFetchRefNote')!.className).toContain(tone);
    expect(changed).toBe(1);
    expect([...container.querySelectorAll('button')].every((b) => !b.disabled)).toBe(true);
  });

  it('a blocked note stays visible when the page re-reads and the plan turns blocked', async () => {
    reference.json = { outcome: 'blocked', resent: false };
    await render(withPlan(ibPlan({ provisional: true })));
    await act(async () => (byId('ibFetchRef') as HTMLButtonElement).click());
    await flush();
    await render(withPlan(ibPlan({ provisional: true, blocked: 'unsettled', orders: [], explain: [] })));
    expect(byId('ibBlocked')).not.toBeNull();
    expect(byId('ibFetchRefNote')!.textContent).toBe('No orders can be sent now, so nothing was fetched.');
  });

  it('words a refusal and an unreachable server, and clears the old note on the next try', async () => {
    resend.status = 409;
    resend.json = { error: 'ib-nothing-to-send' };
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(
      'There are no orders to send: the run is paused, has no closing price, or has no cash left.',
    );
    resend.status = 200;
    resend.json = { logId: 34, sent: true, delivered: true };
    await click('Resend to Telegram');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(byId('ibResendNote')!.textContent).toContain('#34');
    goOffline('POST', '/api/ib/runs/5/resend');
    await click('Resend to Telegram');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(
      'Could not reach the server. Check the connection and try again.',
    );
    expect(byId('ibResendNote')).toBeNull();
  });

  it('disables both buttons while a request is in flight', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    const held = holdNext('POST', '/resend');
    await act(async () => findButton('Resend to Telegram')!.click());
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    held.release();
    await flush();
    expect(calls).toHaveLength(1);
    expect([...container.querySelectorAll('button')].every((b) => !b.disabled)).toBe(true);
  });
});
