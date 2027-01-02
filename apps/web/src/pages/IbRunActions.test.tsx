// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { alertText, buttonByText, inputByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { holdNext } from '../testing/holdFetch';
import { IB_ASSUMED_SPLIT, IB_DETAIL, IB_HELD_DETAIL, ibPlan, ibRunDetail } from '../testing/ib';
import { JUMP_SPLIT, openSplit, TODAY_SENT } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

let detail: unknown = IB_DETAIL;
let detailGets = 0;
let correctionGets = 0;
const del = { method: 'DELETE' as const, url: '/api/ib/runs/5/splits/', status: 204, json: undefined as unknown };
const patch = { method: 'PATCH' as const, url: '/api/ib/runs/5', status: 200, json: { ok: true } as unknown };

const withStatus = (status: 'active' | 'paused' | 'closed') => ibRunDetail({ status });

describe('IbRunPage actions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const findButton = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
  const click = async (text: string) => {
    await act(async () => buttonByText(text).click());
    await flush();
  };
  const render = async () => {
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  };

  beforeEach(() => {
    detail = IB_DETAIL;
    detailGets = 0;
    correctionGets = 0;
    patch.status = 200;
    patch.json = { ok: true };
    del.status = 204;
    del.json = undefined;
    calls = installFetchStub([
      del,
      patch,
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
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'none', effectiveOn: '2026-12-07' } }]);
    expect({ detailGets, correctionGets }).toEqual({ detailGets: before.detailGets + 1, correctionGets: before.correctionGets + 1 });
  });

  it('Close asks first and sends closed only after Confirm', async () => {
    await render();
    await click('Close');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Close this run? No further buys.');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Its figures freeze as of today, nothing dated later can be booked, and a closed run cannot be reopened.');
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

  it('a refused Resume names the split, keeps the page and reads the run again', async () => {
    // the split was found after the page was read: a run that shows one has no Resume in its header
    detail = withStatus('paused');
    patch.status = 409;
    patch.json = { error: 'split-unanswered', split: openSplit({ effectiveOn: '2026-12-07' }) };
    await render();
    detail = IB_HELD_DETAIL;
    const before = detailGets;
    await click('Resume');
    expect(alertText()).toBe('SOXL split on 2026-12-07 is not answered. Answer it on this page first.');
    expect(container.querySelector('h1')!.textContent).toContain('SOXL infinite');
    expect(detailGets).toBe(before + 1);
  });

  it('Resume on a run already resumed elsewhere says so and reads the page again', async () => {
    detail = withStatus('paused');
    await render();
    patch.status = 409;
    patch.json = { error: 'invalid transition' };
    detail = IB_DETAIL;
    const before = detailGets;
    await click('Resume');
    expect(alertText()).toBe('The status of this run had changed already, so nothing was done.');
    expect(detailGets).toBeGreaterThan(before);
    expect(findButton('Pause')).toBeDefined();
  });

  it.each([
    [undefined, openSplit(), 'The split is still on the calendar for 2026-12-08. The run is paused until you answer it below.'],
    ['ko', openSplit(), '분할이 아직 캘린더에 2026-12-08자로 올라 있습니다. 아래에서 답할 때까지 런은 일시정지 상태입니다.'],
    [undefined, JUMP_SPLIT, 'The price still looks like a split on 2026-12-08. The run is paused until you answer it below.'],
    ['ko', JUMP_SPLIT, '가격이 여전히 2026-12-08자 분할처럼 보입니다. 아래에서 답할 때까지 런은 일시정지 상태입니다.'],
  ])('removing an entered split that still stands shows the note over the banner, until it is answered (%s, case %#)', async (lang, standing, sentence) => {
    if (lang) localStorage.setItem('st-lang', lang);
    const note = () => document.querySelector('[data-testid="splitNote"]')?.textContent;
    const pressId = async (id: string) => {
      await act(async () => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());
      await flush();
    };
    detail = ibRunDetail({}, { plan: ibPlan({ assumedSplits: [{ ...IB_ASSUMED_SPLIT, source: 'owner' }] }) });
    await act(async () => root.render(d(LangProvider, null, d(IbRunPage, { id: 5 }))));
    await flush();
    del.status = 200;
    del.json = { paused: standing };
    detail = ibRunDetail({ status: 'paused', pauseCause: 'split' }, { splitHold: standing });
    await pressId('ibSplitRemove-2026-12-08');
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].at(-1)!.click());
    await flush();
    expect(note()).toBe(sentence);
    expect(document.querySelector('[data-testid="ibHoldBanner"]')).not.toBeNull();
    // answered, and no answer about today's orders replaces the note: it goes with the split it names
    detail = IB_DETAIL;
    await pressId('ibTab-corrections');
    expect(document.querySelector('[data-testid="ibHoldBanner"]')).toBeNull();
    expect(note()).toBeUndefined();
    localStorage.removeItem('st-lang');
  });

  it('Resume says what became of today\'s orders', async () => {
    detail = withStatus('paused');
    patch.json = { ok: true, today: TODAY_SENT };
    await render();
    await click('Resume');
    expect(container.querySelector('[data-testid="todayAnswerNote"]')!.textContent).toBe('New orders for today have been sent.');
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
    expect(alertText()).toBe('The status of this run had changed already, so nothing was done.');
  });

  it('Settings opens the dialog prefilled from the run', async () => {
    await render();
    await click('Settings');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Run settings');
    expect(inputByTestId('ibPoolInput').value).toBe('10000.00');
  });
});
