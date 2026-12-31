// IbOrdersPanel: "Resend to Telegram": what it sends and what it says.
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

import { withPlan, resend } from '../../testing/ibOrdersPanel';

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
    calls = installFetchStub([resend]);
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

  it('there is no "Try fetching the current price"', async () => {
    await render({ ...withPlan(ibPlan({ provisional: true })), nowTime: '05:00' });
    expect(byId('ibFetchRef')).toBeNull();
    expect(byId('ibProvisional')).not.toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(1);
  });

  it('words a refusal and an unreachable server, and clears the old note on the next try', async () => {
    resend.status = 409;
    resend.json = { error: 'ib-nothing-to-send' };
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(
      'There is nothing to send again: no orders are fixed for this day, they were cancelled, or the run is not active.',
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

  it('disables the button while a request is in flight', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    const held = holdNext('POST', '/resend');
    await act(async () => findButton('Resend to Telegram')!.click());
    expect(container.querySelector('button')!.disabled).toBe(true);
    held.release();
    await flush();
    expect(calls).toHaveLength(1);
    expect(container.querySelector('button')!.disabled).toBe(false);
  });
});
