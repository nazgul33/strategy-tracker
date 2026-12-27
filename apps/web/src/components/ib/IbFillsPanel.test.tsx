// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import en from '../../i18n/en.json';
import { IB_CYCLES, IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillsPanel } = await import('./IbFillsPanel');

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
const cycles = { url: '/cycles', status: 200, json: IB_CYCLES as unknown };
const list = { url: '/fills', status: 200, json: IB_FILLS as unknown };

describe('IbFillsPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let gets = 0;

  const rows = () => [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));
  const notice = () => document.querySelector('[data-testid="ibFillsNotice"]');
  const add = async () => {
    await h.clickId('ibAddFill');
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    await h.submit();
  };
  const mount = async () => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(d(IbFillsPanel, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onChanged: () => (changed += 1) })),
    );
    await h.flush();
  };

  beforeEach(async () => {
    post.status = 201;
    post.json = { id: 13 };
    list.status = 200;
    list.json = IB_FILLS;
    cycles.status = 200;
    cycles.json = IB_CYCLES;
    changed = 0;
    gets = 0;
    calls = installFetchStub([
      post,
      put,
      del,
      cycles,
      {
        url: '/fills',
        get status() {
          return list.status;
        },
        get json() {
          gets += 1;
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists the fills in the server order, with the order of a fill and the mark of an earlier cycle', () => {
    expect(elementByTestId('ibFillsPanel')).not.toBeNull();
    const r = rows();
    expect(r).toHaveLength(2);
    expect(r[0]!.slice(0, 8)).toEqual(['2026-12-08', 'Buy', '3', '$71.80', '$0.15', '$71.80', 'Main buy', 'at the close']);
    expect(r[1]!.slice(0, 8)).toEqual(['2026-12-01 Cycle 1', 'Sell', '2', '$73.00', '$0.10', '', '—', 'at the close']);
    expect(container.querySelectorAll('tbody tr')[0]!.querySelector('span[title]')).toBeNull();
    expect(container.querySelectorAll('tbody tr')[1]!.querySelector('span[title]')).not.toBeNull();
  });

  it('marks nothing as an earlier cycle when the cycles cannot be read and every fill is of one cycle', async () => {
    cycles.status = 500;
    cycles.json = { error: 'boom' };
    list.json = [IB_FILLS[0]];
    await mount();
    expect(rows()[0]![0]).toBe('2026-12-08');
  });

  it('says where in its day each fill is, and shows its order price unrounded or an empty cell', async () => {
    list.json = [
      { ...IB_FILLS[0]!, id: 41, dayPart: 'before-close', orderPrice: '608650' },
      { ...IB_FILLS[0]!, id: 42, dayPart: 'close' },
      { ...IB_FILLS[0]!, id: 43, dayPart: 'after-close', orderPrice: null },
    ];
    await mount();
    const place = (id: number) => elementByTestId(`ibFillPlace-${id}`).textContent;
    expect([41, 42, 43].map(place)).toEqual(['before the close', 'at the close', 'after the close']);
    expect(rows().map((r) => r[5])).toEqual(['$60.865', '$71.80', '']);
  });

  it('adds a fill, then reloads the list and reports the change', async () => {
    await h.clickId('ibAddFill');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Add fill');
    list.json = [{ ...IB_FILLS[0]!, id: 13 }, ...IB_FILLS];
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    const before = gets;
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
    expect(rows()).toHaveLength(3);
  });

  it('defaults a new fill to the date the server sent, and an edit keeps the fill\'s own date', async () => {
    await h.clickId('ibAddFill');
    expect(h.value('ibFillDateInput')).toBe('2026-12-09');
    await h.click('Cancel');
    await h.clickId('ibFillEdit-11');
    expect(h.value('ibFillDateInput')).toBe('2026-12-01');
  });

  it('edits a fill with the fee rate of its own cycle', async () => {
    await h.clickId('ibFillEdit-11');
    expect(h.value('ibFillSharesInput')).toBe('2');
    await h.type('ibFillSharesInput', '30');
    await h.type('ibFillPriceInput', '46');
    expect(h.value('ibFillFeeInput')).toBe('0.35');
    const before = gets;
    await h.click('Save');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/fills/11');
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('deletes from the row straight on the confirm step', async () => {
    await h.clickId('ibFillDelete-12');
    expect(h.findButton('Delete for real')).toBeDefined();
    expect(calls).toHaveLength(0);
    list.json = [IB_FILLS[1]];
    await h.click('Delete for real');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('DELETE');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/fills/12');
    expect(changed).toBe(1);
    expect(rows()).toHaveLength(1);
  });

  it('does not report a change when the dialog is cancelled or refused', async () => {
    await h.clickId('ibAddFill');
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    post.status = 422;
    post.json = { error: 'ib-negative-cash' };
    await h.clickId('ibAddFill');
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    await h.submit();
    expect(h.dialogOpen()).toBe(true);
    expect(changed).toBe(0);
  });

  it('shows the notice when the booked set left the cycle running, and takes it away when the next dialog opens', async () => {
    post.json = { id: 13, alsoIds: [14], endedCycle: false };
    await add();
    expect(notice()!.textContent).toBe(en['ib.fill.alsoContinues']);
    await h.clickId('ibAddFill');
    expect(notice()).toBeNull();
  });

  it('shows nothing for a plain add or an add that ended the cycle', async () => {
    await add();
    expect(notice()).toBeNull();
    post.json = { id: 13, alsoIds: [14], endedCycle: true };
    await add();
    expect(notice()).toBeNull();
  });

  it('shows an empty note and keeps the Add button', async () => {
    list.json = [];
    await mount();
    expect(container.textContent).toContain('No fills.');
    expect(document.querySelector('[data-testid="ibAddFill"]')).not.toBeNull();
    expect(document.querySelector('table')).toBeNull();
  });

  it('shows the error with Retry, and the rows come back after a retry', async () => {
    list.status = 500;
    list.json = { error: 'boom' };
    await mount();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    list.status = 200;
    list.json = IB_FILLS;
    await h.click('Retry');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(rows()).toHaveLength(2);
  });
});
