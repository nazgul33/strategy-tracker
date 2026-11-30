// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { inputByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { holdNext } from '../testing/holdFetch';
import { goOffline } from '../testing/offline';
import { IB_ASSUMED_SPLIT, IB_DETAIL, IB_HELD_DETAIL, ibPlan, ibRunDetail } from '../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

let detail: unknown = IB_DETAIL;
let detailGets = 0;
let correctionGets = 0;
const patch = { method: 'PATCH' as const, url: '/api/ib/runs/5', status: 200, json: { ok: true } as unknown };
const resend = { method: 'POST' as const, url: '/api/ib/runs/5/resend', status: 200, json: { logId: 41, sent: true } as unknown };

const withStatus = (status: 'active' | 'paused' | 'closed') => ibRunDetail({ status });

describe('IbRunPage actions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const findButton = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
  const buttonByText = (text: string) => {
    const btn = findButton(text);
    if (!btn) throw new Error(`button [${text}] not found`);
    return btn;
  };
  const click = async (text: string) => {
    await act(async () => buttonByText(text).click());
    await flush();
  };
  const render = async () => {
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  };
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;

  beforeEach(() => {
    detail = IB_DETAIL;
    detailGets = 0;
    correctionGets = 0;
    patch.status = 200;
    patch.json = { ok: true };
    resend.status = 200;
    resend.json = { logId: 41, sent: true };
    calls = installFetchStub([
      patch,
      resend,
      { url: '/cycles', json: [] },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { method: 'POST', url: '/corrections', status: 201, json: { id: 9 } },
      {
        url: '/corrections',
        get json() {
          correctionGets += 1;
          return [];
        },
      },
      { url: '/log', json: { entries: [], nextBefore: null } },
      {
        url: '/api/ib/runs/5',
        get json() {
          detailGets += 1;
          return detail;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('Pause sends the status and reloads the run', async () => {
    await render();
    const before = detailGets;
    await click('Pause');
    expect([...calls]).toEqual([{ method: 'PATCH', url: '/api/ib/runs/5', body: { status: 'paused' } }]);
    expect(detailGets).toBe(before + 1);
  });

  it('Resume sends active for a paused run', async () => {
    detail = withStatus('paused');
    await render();
    expect(findButton('Pause')).toBeUndefined();
    await click('Resume');
    expect([...calls]).toEqual([{ method: 'PATCH', url: '/api/ib/runs/5', body: { status: 'active' } }]);
  });

  it('has no Resume button while the run waits for an answer about a split, but can still be closed', async () => {
    detail = IB_HELD_DETAIL;
    await render();
    expect(findButton('Resume')).toBeUndefined();
    expect(findButton('Pause')).toBeUndefined();
    expect(findButton('Close')).toBeDefined();
  });

  it('answering an assumed split reloads the run and the open tab', async () => {
    detail = { ...IB_DETAIL, plan: ibPlan({ assumedSplits: [IB_ASSUMED_SPLIT] }) };
    await render();
    await click('Corrections');
    const before = { detailGets, correctionGets };
    await click('Split as assumed');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'split', effectiveOn: '2026-12-08' } }]);
    expect({ detailGets, correctionGets }).toEqual({ detailGets: before.detailGets + 1, correctionGets: before.correctionGets + 1 });
  });

  it('answering a suspected split reloads the run and the open tab', async () => {
    detail = IB_HELD_DETAIL;
    await render();
    await click('Corrections');
    const before = { detailGets, correctionGets };
    await click('No split');
    await click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'none' } }]);
    expect({ detailGets, correctionGets }).toEqual({ detailGets: before.detailGets + 1, correctionGets: before.correctionGets + 1 });
  });

  it('Close asks first and sends closed only after Confirm', async () => {
    await render();
    await click('Close');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Close this run? No further buys.');
    expect(calls).toHaveLength(0);
    await click('Confirm');
    expect([...calls]).toEqual([{ method: 'PATCH', url: '/api/ib/runs/5', body: { status: 'closed' } }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('Cancel on the close question sends nothing', async () => {
    await render();
    await click('Close');
    await click('Cancel');
    expect(calls).toHaveLength(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('words the split-hold refusal of a status change and keeps the page', async () => {
    detail = withStatus('paused');
    patch.status = 409;
    patch.json = { error: 'ib-split-hold' };
    await render();
    await click('Resume');
    expect(alertText()).toBe('A split may have happened. Enter the split, or say there was none, before resuming this run.');
    expect(container.querySelector('h1')!.textContent).toContain('SOXL infinite');
  });

  it('words an unreachable server', async () => {
    await render();
    goOffline('PATCH', '/api/ib/runs/5');
    await click('Pause');
    expect(alertText()).toBe('Could not reach the server. Check the connection and try again.');
  });

  it('a closed run has no status buttons and no Settings', async () => {
    detail = withStatus('closed');
    await render();
    for (const text of ['Pause', 'Resume', 'Close', 'Settings']) expect(findButton(text)).toBeUndefined();
    expect(findButton('Fills')).toBeDefined();
    expect(container.querySelector('h1')!.textContent).toContain('Closed');
  });

  it('disables the other status buttons while a status change is in flight', async () => {
    await render();
    const held = holdNext('PATCH', '/api/ib/runs/5');
    await act(async () => buttonByText('Pause').click());
    const status = [...document.querySelectorAll('button')].filter((b) => ['…', 'Close'].includes(b.textContent ?? ''));
    expect(status).toHaveLength(2);
    expect(status.every((b) => b.disabled)).toBe(true);
    held.release();
    await flush();
    expect(calls).toHaveLength(1);
  });

  it('closes the confirmation after a failed close and shows the error', async () => {
    patch.status = 409;
    patch.json = { error: 'invalid transition' };
    await render();
    await click('Close');
    await click('Confirm');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(alertText()).toBe('The request failed (invalid transition).');
  });

  it('Settings opens the dialog prefilled from the run', async () => {
    await render();
    await click('Settings');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Run settings');
    expect(inputByTestId('ibPoolInput').value).toBe('10000.00');
  });

  it('Resend calls resend(id, true) and shows the note', async () => {
    await render();
    await click('Resend to Telegram');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/resend', body: { send: true } }]);
    expect(document.querySelector('[data-testid="ibResendNote"]')!.textContent).toBe(
      'Sent to Telegram and saved to the daily log (entry #41).',
    );
  });

  it('Save to log calls resend(id, false) on a provisional plan', async () => {
    resend.json = { logId: 42, sent: false };
    detail = { ...IB_DETAIL, plan: ibPlan({ provisional: true }) };
    await render();
    await click('Save to log');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/resend', body: { send: false } }]);
    expect(document.querySelector('[data-testid="ibResendNote"]')!.textContent).toBe('Saved to the daily log (entry #42).');
  });

  it('words ib-nothing-to-send', async () => {
    resend.status = 409;
    resend.json = { error: 'ib-nothing-to-send' };
    await render();
    await click('Resend to Telegram');
    expect(alertText()).toBe('There are no orders to send: the run is paused, has no closing price, or has no cash left.');
  });
});
