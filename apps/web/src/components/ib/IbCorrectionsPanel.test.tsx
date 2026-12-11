// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { IB_CORRECTIONS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCorrectionsPanel } = await import('./IbCorrectionsPanel');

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

const post = { method: 'POST' as const, url: '/corrections', status: 201, json: { id: 9 } as unknown };
const splitPost = { method: 'POST' as const, url: '/splits', status: 201, json: { id: 9 } as unknown };
const del = { method: 'DELETE' as const, url: '/corrections/', status: 204, json: undefined as unknown };
const list = { url: '/corrections', status: 200, json: IB_CORRECTIONS as unknown };

describe('IbCorrectionsPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let gets = 0;
  let cashAdjustable = true;

  const rows = () => [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));
  const mount = async () => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(d(IbCorrectionsPanel, { runId: 5, costPpm: 700, today: '2026-12-09', cashAdjustable, cycleStart: '2026-12-01', onChanged: async () => void (changed += 1) })),
    );
    await h.flush();
  };

  beforeEach(async () => {
    post.status = 201;
    post.json = { id: 9 };
    del.status = 204;
    del.json = undefined;
    list.status = 200;
    list.json = IB_CORRECTIONS;
    changed = 0;
    gets = 0;
    cashAdjustable = true;
    calls = installFetchStub([
      post,
      splitPost,
      del,
      {
        url: '/corrections',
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

  it('words each kind of correction in the server order', () => {
    expect(rows()).toEqual([
      ['2026-12-05', 'Split', '2 for 1', 'SOXL 2 for 1', 'Take back'],
      ['2026-12-04', 'Shares and price fix', '190 shares at $30.43', 'matches the broker', ''],
      ['2026-12-03', 'Cash adjustment', '-$12.34', 'bank fee', ''],
      ['2026-12-02', 'Split check', 'No split', '—', ''],
    ]);
  });

  it('names every column, the one of the Take back button included', () => {
    expect([...container.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Date', 'Correction', 'What it set', 'Note', 'Actions']);
  });

  it('words a reverse split as 1 for 4 and a cash gain with a plus sign', async () => {
    list.json = [
      { ...IB_CORRECTIONS[0]!, id: 8, ratioNum: 1, ratioDen: 4 },
      { ...IB_CORRECTIONS[2]!, id: 7, amountCents: 5_000 },
    ];
    await mount();
    expect(rows().map((r) => r[2])).toEqual(['1 for 4', '+$50.00']);
  });

  it('an answer whose ratio is not the recorded one says so under what it set', async () => {
    const notes = () => [...container.querySelectorAll('[data-testid^="ibCorrMismatch-"]')].map((n) => [n.getAttribute('data-testid'), n.textContent]);
    expect(notes()).toEqual([]);
    list.json = [
      { ...IB_CORRECTIONS[0]!, id: 8, ratioNum: 3, ratioDen: 2, ratioMismatch: true, recordedRatio: { ratioNum: 2, ratioDen: 1 } },
      IB_CORRECTIONS[1]!,
    ];
    await mount();
    expect(notes()).toEqual([['ibCorrMismatch-8', 'Differs from the recorded split (2 for 1). Take it back and answer again.']]);
    expect(rows()[0]![2]).toBe('3 for 2Differs from the recorded split (2 for 1). Take it back and answer again.');
    expect(rows()[1]![2]).toBe('190 shares at $30.43');
  });

  it('only an answer to a split has a Take back button', async () => {
    const rowButtons = () => [...container.querySelectorAll('tbody button')].map((b) => b.getAttribute('data-testid'));
    expect(rowButtons()).toEqual(['ibCorrTakeBack-4']);
    const labels = [...container.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Cash adjustment', 'Split', 'Take back']);
    expect(container.textContent).toContain(
      'Corrections cannot be edited. An answer to a split can be taken back; to fix any other correction, add another.',
    );
    list.json = [{ ...IB_CORRECTIONS[0]!, answersSplit: false }, { ...IB_CORRECTIONS[3]!, answersSplit: true }];
    await mount();
    expect(rowButtons()).toEqual(['ibCorrTakeBack-1']);
  });

  it('Take back confirms, deletes and reloads', async () => {
    await h.clickId('ibCorrTakeBack-4');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Take this answer back? The split is assumed again until you answer.',
    );
    expect(calls).toHaveLength(0);
    const before = gets;
    await h.click('Confirm');
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/ib/runs/5/corrections/4']]);
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('a second confirm of a take-back while the reload runs posts nothing', async () => {
    let release: () => void = () => {};
    await act(async () => root.render(null));
    await act(async () =>
      root.render(
        d(IbCorrectionsPanel, {
          runId: 5,
          costPpm: 700,
          today: '2026-12-09',
          cashAdjustable,
          cycleStart: '2026-12-01',
          onChanged: () => new Promise<void>((resolve) => (release = resolve)),
        }),
      ),
    );
    await h.flush();
    await h.clickId('ibCorrTakeBack-4');
    await h.click('Confirm');
    expect(calls.map((c) => c.method)).toEqual(['DELETE']);
    // The question is closed while the page reads again; asking again finds the confirm still busy.
    await h.clickId('ibCorrTakeBack-4');
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === '…');
    expect(confirm?.disabled).toBe(true);
    await act(async () => confirm!.click());
    expect(calls.map((c) => c.method)).toEqual(['DELETE']);
    await act(async () => release());
    await h.flush();
  });

  it('Cancel on the Take back question deletes nothing', async () => {
    await h.clickId('ibCorrTakeBack-4');
    await h.click('Cancel');
    expect(calls).toHaveLength(0);
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(0);
  });

  it('words a refusal to take an answer back and keeps the question open', async () => {
    del.status = 422;
    del.json = { error: 'ib-correction-not-removable' };
    await h.clickId('ibCorrTakeBack-4');
    await h.click('Confirm');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Only an answer to a reported split can be taken back.');
    expect(h.dialogOpen()).toBe(true);
    expect(changed).toBe(0);
  });

  it('adds a cash adjustment, then reloads the list and reports the change', async () => {
    await h.clickId('ibCorrCash');
    expect(document.querySelector('[data-testid="ibCashDateInput"]')).toBeNull();
    await h.type('ibCashAmountInput', '-12.34');
    const before = gets;
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ kind: 'cash', amountCents: -1234 });
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('opens the split dialog on today with no suggested ratio, saves through /splits and reloads', async () => {
    await h.clickId('ibCorrSplit');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Enter split ratio');
    expect(h.value('ibSplitDate')).toBe('2026-12-09');
    expect(h.value('ibSplitNum')).toBe('');
    expect(h.value('ibSplitDen')).toBe('');
    await h.type('ibSplitNum', '1');
    await h.type('ibSplitDen', '4');
    const before = gets;
    await h.submit();
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/ib/runs/5/splits', body: { effectiveOn: '2026-12-09', ratioNum: 1, ratioDen: 4 } },
    ]);
    expect(gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(h.dialogOpen()).toBe(false);
  });

  it('the tab has no Fix shares and price button; the banners keep theirs', () => {
    expect(document.querySelector('[data-testid="ibCorrManual"]')).toBeNull();
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Fix shares and price');
  });

  it('a cycle with a buy: no cash button', async () => {
    cashAdjustable = false;
    await mount();
    expect(document.querySelector('[data-testid="ibCorrCash"]')).toBeNull();
    expect(document.querySelector('[data-testid="ibCorrSplit"]')).not.toBeNull();
  });

  it('words the refusals of a late cash adjustment and of a manual fix that answers no split', async () => {
    post.status = 422;
    post.json = { error: 'ib-cash-after-buy' };
    await h.clickId('ibCorrCash');
    await h.type('ibCashAmountInput', '5');
    await h.submit();
    expect(h.errorText()).toBe("A cash adjustment is allowed only before the current cycle's first buy.");
    expect(lookup('en', 'ibErr.ib-manual-not-split')).toBe(
      'Shares and price can be fixed only as the answer to a split: a recorded split, a split hold or a split the calendar expects.',
    );
    expect(lookup('ko', 'ibErr.ib-cash-after-buy')).toBe('현금 조정은 현재 사이클의 첫 매수 전에만 할 수 있습니다.');
    expect(lookup('ko', 'ibErr.ib-manual-not-split')).toBe('주식 수와 가격은 분할에 대한 답으로만 고칠 수 있습니다: 기록된 분할, 분할 보류, 또는 캘린더가 예고한 분할.');
  });

  it('words a server refusal in the dialog and reports no change', async () => {
    post.status = 422;
    post.json = { error: 'ib-cycle-closed' };
    await h.clickId('ibCorrCash');
    await h.type('ibCashAmountInput', '5');
    await h.submit();
    expect(h.errorText()).toBe('This belongs to a cycle that has ended. An ended cycle cannot be changed.');
    expect(h.dialogOpen()).toBe(true);
    expect(changed).toBe(0);
  });

  it('does not report a change when a dialog is cancelled', async () => {
    await h.clickId('ibCorrSplit');
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(0);
  });

  it('shows an empty note and keeps the buttons', async () => {
    list.json = [];
    await mount();
    expect(container.textContent).toContain('No corrections.');
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelector('[data-testid="ibCorrCash"]')).not.toBeNull();
  });

  it('shows the error with Retry, and the rows come back after a retry', async () => {
    list.status = 500;
    list.json = { error: 'boom' };
    await mount();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    list.status = 200;
    list.json = IB_CORRECTIONS;
    await h.click('Retry');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(rows()).toHaveLength(4);
  });
});
