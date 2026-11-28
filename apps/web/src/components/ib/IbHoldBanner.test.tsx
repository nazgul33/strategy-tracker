// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDto, IbSplitHoldDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { inputByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { goOffline } from '../../testing/offline';
import { IB_RUN, IB_SPLIT_HOLD } from '../../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbHoldBanner } = await import('./IbHoldBanner');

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

const HELD: IbRunDto = { ...IB_RUN, status: 'paused', holdReason: 'split-suspected' };
const post = { method: 'POST' as const, url: '/api/ib/runs/5/corrections', status: 201, json: { id: 9 } as unknown };

describe('IbHoldBanner', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const mount = async (run: IbRunDto, hold: IbSplitHoldDto | null) => {
    await act(async () => root.render(d(IbHoldBanner, { run, hold, today: '2026-12-08', onChanged: () => (changed += 1) })));
    await flush();
  };
  const findButton = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
  const click = async (text: string) => {
    const btn = findButton(text);
    if (!btn) throw new Error(`button [${text}] not found`);
    await act(async () => btn.click());
    await flush();
  };
  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;

  beforeEach(async () => {
    post.status = 201;
    post.json = { id: 9 };
    changed = 0;
    calls = installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount(HELD, IB_SPLIT_HOLD);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('says the run is paused for a suspected split and shows the two closes', () => {
    expect(byId('ibHoldBanner')!.textContent).toContain('This run is paused because a stock split is suspected.');
    expect(byId('ibHoldCloses')!.textContent).toBe('Closes: 2026-12-04 $60.00 → 2026-12-07 $30.00');
    for (const text of ['Enter split ratio', 'Fix shares and price', 'No split']) expect(findButton(text)).toBeDefined();
  });

  it('shows the actions without closes when the detail has none', async () => {
    await mount(HELD, null);
    expect(byId('ibHoldBanner')).not.toBeNull();
    expect(byId('ibHoldCloses')).toBeNull();
    expect(findButton('No split')).toBeDefined();
  });

  it('shows dashes for a close that is missing', async () => {
    await mount(HELD, { ...IB_SPLIT_HOLD, prevDate: null, prevClose: null, suggested: null });
    expect(byId('ibHoldCloses')!.textContent).toBe('Closes: — — → 2026-12-07 $30.00');
  });

  it('shows nothing without a hold reason', async () => {
    await mount({ ...IB_RUN }, null);
    expect(byId('ibHoldBanner')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('posts the split pre-filled from the suggestion and reloads', async () => {
    await click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('2');
    expect(inputByTestId('ibSplitDen').value).toBe('1');
    await click('Save');
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'split', effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 } },
    ]);
    expect(changed).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('posts an edited split, such as a 1-for-4 reverse split', async () => {
    await click('Enter split ratio');
    await type('ibSplitDate', '2026-12-08');
    await type('ibSplitNum', '1');
    await type('ibSplitDen', '4');
    await click('Save');
    expect(calls[0]!.body).toEqual({ kind: 'split', effectiveOn: '2026-12-08', ratioNum: 1, ratioDen: 4 });
  });

  it('starts empty and dated today when nothing is suggested', async () => {
    await mount(HELD, { ...IB_SPLIT_HOLD, lastDate: null, suggested: null });
    await click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-08');
    expect(inputByTestId('ibSplitNum').value).toBe('');
    expect(inputByTestId('ibSplitDen').value).toBe('');
  });

  it.each([
    ['1 / 1', '1', '1'],
    ['an empty ratio', '', ''],
    ['0 / 2', '0', '2'],
    ['1001 / 1', '1001', '1'],
    ['2.5 / 1', '2.5', '1'],
  ])('refuses %s without a request', async (_name, num, den) => {
    await click('Enter split ratio');
    await type('ibSplitNum', num);
    await type('ibSplitDen', den);
    await click('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'ibErr.invalid-ratio'));
    expect(changed).toBe(0);
  });

  it('refuses a date that is not YYYY-MM-DD', async () => {
    await click('Enter split ratio');
    await type('ibSplitDate', '12/07/2026');
    await click('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'manualInvalidDate'));
  });

  it('posts the fixed shares and average price, dated from the second close by default', async () => {
    await click('Fix shares and price');
    expect(inputByTestId('ibManualDate').value).toBe('2026-12-07');
    await type('ibManualShares', '16');
    await type('ibManualAvg', '30.43');
    await click('Save');
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'manual', effectiveOn: '2026-12-07', shares: 16, avgPrice: '30.43' } },
    ]);
    expect(changed).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('dates the fix today when there is no second close', async () => {
    await mount(HELD, null);
    await click('Fix shares and price');
    expect(inputByTestId('ibManualDate').value).toBe('2026-12-08');
  });

  it.each([
    ['shares', 'ibManualShares', '0', 'manualInvalidQty'],
    ['shares as text', 'ibManualShares', '1.5', 'manualInvalidQty'],
    ['a price of 0', 'ibManualAvg', '0', 'manualInvalidPrice'],
    ['a price that is not a number', 'ibManualAvg', 'abc', 'manualInvalidPrice'],
    ['a date', 'ibManualDate', 'soon', 'manualInvalidDate'],
  ])('refuses bad %s in the fix without a request', async (_name, id, value, key) => {
    await click('Fix shares and price');
    await type('ibManualShares', '16');
    await type('ibManualAvg', '30.43');
    await type(id, value);
    await click('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', key));
  });

  it('asks before "No split", then posts a none correction with no date', async () => {
    await click('No split');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Mark this as a false alarm? The run resumes with its books unchanged.',
    );
    expect(calls).toHaveLength(0);
    await click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'none' } }]);
    expect(changed).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('Cancel on the "No split" question sends nothing', async () => {
    await click('No split');
    await click('Cancel');
    expect(calls).toHaveLength(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('words a server refusal and keeps the dialog open', async () => {
    post.status = 422;
    post.json = { error: 'correction-date-in-future' };
    await click('Enter split ratio');
    await click('Save');
    expect(alertText()).toBe('The date is after today (New York time).');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(changed).toBe(0);
  });

  it('words a refusal of "No split" and an unreachable server', async () => {
    post.status = 409;
    post.json = { error: 'ib-no-split-hold' };
    await click('No split');
    await click('Confirm');
    expect(alertText()).toBe('This run is not waiting for an answer about a split.');
    goOffline('POST', '/corrections');
    await click('Confirm');
    expect(alertText()).toBe('Could not reach the server. Check the connection and try again.');
    expect(changed).toBe(0);
  });
});
