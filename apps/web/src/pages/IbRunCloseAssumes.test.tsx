// IbRunPage: closing or pausing a run on a day whose orders were sent and are not settled says that they are assumed from the close.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../api.ib.types';
import { lookup } from '../i18n/catalog';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { IB_DETAIL } from '../testing/ib';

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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const LINE = "Today's orders were sent. Unless you book today's fills, they are assumed from today's close.";
const CLOSE_ASK = 'Close this run? No further buys.';
const TODAY = { date: IB_DETAIL.today, assumedFills: null };
const patch = { method: 'PATCH' as const, url: '/api/ib/runs/5', status: 200, json: { ok: true } as unknown };

describe('IbRunPage closing and pausing with orders sent today', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let detail: IbRunDetailDto = IB_DETAIL;

  const buttonByText = (text: string) => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === text);
    if (!btn) throw new Error(`button [${text}] not found`);
    return btn;
  };
  const click = async (text: string) => {
    await act(async () => buttonByText(text).click());
    await flush();
  };
  const render = async () => {
    await act(async () => root.render(d(LangProvider, null, d(IbRunPage, { id: 5 }))));
    await flush();
  };
  const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? null;
  const patches = () => [...calls].filter((c) => c.method === 'PATCH');

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    detail = IB_DETAIL;
    calls = installFetchStub([
      patch,
      { url: '/cycles', json: [] },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { url: '/corrections', json: [] },
      { url: '/log', json: { entries: [], nextBefore: null } },
      { url: '/api/ib/runs/5', get json() { return detail; } },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('the confirmation of Close has the line when today is a day to settle', async () => {
    detail = { ...IB_DETAIL, warnDays: [{ date: '2026-12-07', assumedFills: 2 }, TODAY] };
    await render();
    await click('Close');
    expect(dialogText()).toContain(CLOSE_ASK);
    expect(dialogText()).toContain(LINE);
    expect(patches()).toHaveLength(0);
    await click('Confirm');
    expect(patches()).toHaveLength(1);
  });

  it('the confirmation of Close has no line when only an earlier day is to settle, or none', async () => {
    detail = { ...IB_DETAIL, warnDays: [{ date: '2026-12-07', assumedFills: 2 }] };
    await render();
    await click('Close');
    expect(dialogText()).toContain(CLOSE_ASK);
    expect(dialogText()).not.toContain(LINE);
    await click('Cancel');

    detail = IB_DETAIL;
    await render();
    await click('Close');
    expect(dialogText()).not.toContain(LINE);
  });

  it('Pause asks first when today is a day to settle, with the line, and sends only after Confirm', async () => {
    detail = { ...IB_DETAIL, warnDays: [TODAY] };
    await render();
    await click('Pause');
    expect(dialogText()).toContain(LINE);
    expect(patches()).toHaveLength(0);
    await click('Cancel');
    expect(patches()).toHaveLength(0);

    await click('Pause');
    await click('Confirm');
    expect(patches().map((c) => c.body)).toEqual([{ status: 'paused' }]);
  });

  it('Pause goes straight through when today is not a day to settle', async () => {
    detail = { ...IB_DETAIL, warnDays: [{ date: '2026-12-07', assumedFills: 2 }] };
    await render();
    await click('Pause');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(patches().map((c) => c.body)).toEqual([{ status: 'paused' }]);
  });

  it('words the line in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    detail = { ...IB_DETAIL, warnDays: [TODAY] };
    await render();
    await click(lookup('ko', 'actionClose'));
    expect(dialogText()).toContain(lookup('ko', 'ib.closeAssumes'));
    expect(lookup('ko', 'ib.closeAssumes')).not.toMatch(/[{}]|ib\./);
  });
});
