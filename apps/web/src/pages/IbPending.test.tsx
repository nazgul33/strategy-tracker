// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunSummaryDto } from '../api.ib.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_SUMMARY, IB_SUMMARY_REVERSE } from '../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPage } = await import('./IbPending');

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

const EMPTY = 'Nothing is waiting: no day on assumed fills and no screenshot fill to confirm.';
const SERVER_ERROR = 'The server had a problem (http-500). Try again; if it keeps failing, check the server log.';
const list = { url: '/api/ib/runs', status: 200, json: [] as unknown };

const run = (over: Partial<IbRunSummaryDto>): IbRunSummaryDto => ({ ...IB_SUMMARY, ...over });

describe('IbPendingPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async () => {
    await act(async () => root.render(d(IbPendingPage)));
    await flush();
  };
  const section = (id: number) => container.querySelector(`[data-testid="ibPendingRun-${id}"]`);
  const sectionIds = () => [...container.querySelectorAll('[data-testid^="ibPendingRun-"]')].map((s) => s.getAttribute('data-testid'));

  beforeEach(() => {
    list.status = 200;
    list.json = [];
    installFetchStub([list]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists only the runs with days to settle: the name linked to the Pending tab, the ticker and the count', async () => {
    list.json = [run({ pendingCount: 2 }), IB_SUMMARY_REVERSE, run({ id: 7, name: 'UPRO infinite', ticker: 'UPRO', pendingCount: 1 })];
    await render();
    expect(container.querySelector('[data-testid="ib-pending-page"] h1')!.textContent).toBe('Pending');
    expect(sectionIds()).toEqual(['ibPendingRun-5', 'ibPendingRun-7']);

    const link = section(5)!.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('#/ib/5?tab=pending');
    expect(link.textContent).toBe('SOXL infinite');
    expect(section(5)!.textContent).toContain('SOXL');
    expect(section(5)!.textContent).toContain('2 days wait to be settled');

    expect(section(7)!.querySelector('a')!.getAttribute('href')).toBe('#/ib/7?tab=pending');
    expect(section(7)!.textContent).toContain('UPRO');
    expect(section(7)!.textContent).toContain('1 day waits to be settled');
    expect(container.textContent).not.toContain(EMPTY);
  });

  it('lists a run with only waiting screenshot fills, with one line for them, and one line for each count a run has', async () => {
    list.json = [
      run({ waitingCount: 3 }),
      run({ id: 7, name: 'UPRO infinite', ticker: 'UPRO', pendingCount: 2, waitingCount: 1 }),
      run({ id: 8, name: 'SPXL infinite', ticker: 'SPXL', pendingCount: 1 }),
      IB_SUMMARY_REVERSE,
    ];
    await render();
    expect(sectionIds()).toEqual(['ibPendingRun-5', 'ibPendingRun-7', 'ibPendingRun-8']);

    const lines = (id: number) => [...section(id)!.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines(5)).toEqual(['3 screenshot fills waiting']);
    expect(lines(7)).toEqual(['2 days wait to be settled', '1 screenshot fill waiting']);
    expect(lines(8)).toEqual(['1 day waits to be settled']);
    expect(section(5)!.querySelector('a')!.getAttribute('href')).toBe('#/ib/5?tab=pending');
    expect(container.textContent).not.toContain(EMPTY);
  });

  it('lists a paused run and a closed one: a run closed on a day whose orders went out keeps that day assumed', async () => {
    list.json = [run({ id: 8, status: 'closed', pendingCount: 3 }), run({ id: 9, status: 'paused', pendingCount: 1 })];
    await render();
    expect(sectionIds()).toEqual(['ibPendingRun-8', 'ibPendingRun-9']);
    expect(section(8)!.querySelector('a')!.getAttribute('href')).toBe('#/ib/8?tab=pending');
    expect(section(8)!.textContent).toContain('3 days wait to be settled');
  });

  it('lists a closed run that has only waiting screenshot fills and no assumed day', async () => {
    list.json = [run({ id: 8, status: 'closed', pendingCount: 0, waitingCount: 2 })];
    await render();
    expect(sectionIds()).toEqual(['ibPendingRun-8']);
    expect(section(8)!.querySelector('a')!.getAttribute('href')).toBe('#/ib/8?tab=pending');
    expect([...section(8)!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['2 screenshot fills waiting']);
    expect(container.textContent).not.toContain(EMPTY);
  });

  it('says so when no run has a day to settle, a closed one included', async () => {
    list.json = [IB_SUMMARY, IB_SUMMARY_REVERSE, run({ id: 8, status: 'closed', pendingCount: 0 })];
    await render();
    expect(container.textContent).toContain(EMPTY);
    expect(sectionIds()).toEqual([]);
  });

  it('says so when there is no run at all', async () => {
    await render();
    expect(container.textContent).toContain(EMPTY);
  });

  it('a failed list read shows the error with Retry and no empty note, and recovers', async () => {
    list.status = 500;
    list.json = {};
    await render();
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(SERVER_ERROR);
    expect(container.textContent).not.toContain(EMPTY);

    list.status = 200;
    list.json = [run({ pendingCount: 2 })];
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(sectionIds()).toEqual(['ibPendingRun-5']);
  });
});
