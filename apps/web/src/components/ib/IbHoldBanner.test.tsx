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
const NO_BARS =
  'This run is paused because no close is stored for the last two trading days, which can mean a stock split or a trading halt. Enter the split, fix the shares and average price, or say there was no split, before it can run again.';
const post = { method: 'POST' as const, url: '/api/ib/runs/5/corrections', status: 201, json: { id: 9 } as unknown };
// Entering a ratio goes to /splits; it answers as the corrections route is set to.
const splitPost = {
  method: 'POST' as const,
  url: '/api/ib/runs/5/splits',
  get status() {
    return post.status;
  },
  get json() {
    return post.json;
  },
};

describe('IbHoldBanner', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const mount = async (run: IbRunDto, hold: IbSplitHoldDto | null) => {
    await act(async () => root.render(d(IbHoldBanner, { run, hold, today: '2026-12-08', onChanged: async () => void (changed += 1) })));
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
    calls = installFetchStub([post, splitPost]);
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
    expect(byId('ibHoldBanner')!.textContent).toContain(
      'This run is paused because prices moved like a stock split and the price provider reports none. Enter the split, fix the shares and average price, or say there was no split, before it can run again.',
    );
    expect(byId('ibHoldCloses')!.textContent).toBe('Closes: 2026-12-04 $60.00 → 2026-12-07 $30.00');
    for (const text of ['Enter split ratio', 'Fix shares and price', 'No split']) expect(findButton(text)).toBeDefined();
  });

  it('shows the actions without closes when the detail has none', async () => {
    await mount(HELD, null);
    expect(byId('ibHoldText')!.textContent).toBe(NO_BARS);
    expect(byId('ibHoldBanner')).not.toBeNull();
    expect(byId('ibHoldCloses')).toBeNull();
    expect(findButton('No split')).toBeDefined();
  });

  it('a hold without the two closes says that no close is stored, not that prices moved', async () => {
    expect(byId('ibHoldText')!.textContent).toBe(lookup('en', 'ib.hold.text'));
    await mount(HELD, { ...IB_SPLIT_HOLD, prevClose: null, lastClose: null, suggested: null });
    expect(byId('ibHoldText')!.textContent).toBe(NO_BARS);
    expect(byId('ibHoldBanner')!.textContent).not.toContain('prices moved');
    expect(byId('ibHoldCloses')!.textContent).toBe('Closes: 2026-12-04 — → 2026-12-07 —');
    expect(lookup('ko', 'ib.hold.textNoBars')).toBe(
      '최근 두 거래일의 종가가 저장되어 있지 않아 런을 일시정지했습니다. 주식 분할이나 거래 정지일 수 있습니다. 분할을 입력하거나, 수량과 평단가를 수정하거나, 분할이 아니라고 답해야 다시 실행됩니다.',
    );
  });

  it('shows dashes for a close that is missing', async () => {
    await mount(HELD, { ...IB_SPLIT_HOLD, prevDate: null, prevClose: null, suggested: null });
    expect(byId('ibHoldText')!.textContent).toBe(NO_BARS);
    expect(byId('ibHoldCloses')!.textContent).toBe('Closes: — — → 2026-12-07 $30.00');
  });

  it('shows nothing without a hold reason', async () => {
    await mount({ ...IB_RUN }, null);
    expect(byId('ibHoldBanner')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('enters the split pre-filled from the suggestion and reloads', async () => {
    await click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('2');
    expect(inputByTestId('ibSplitDen').value).toBe('1');
    await click('Save');
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/ib/runs/5/splits', body: { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 } },
    ]);
    expect(changed).toBe(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('enters an edited split, such as a 1-for-4 reverse split', async () => {
    await click('Enter split ratio');
    await type('ibSplitDate', '2026-12-08');
    await type('ibSplitNum', '1');
    await type('ibSplitDen', '4');
    await click('Save');
    expect(calls[0]!.body).toEqual({ effectiveOn: '2026-12-08', ratioNum: 1, ratioDen: 4 });
  });

  it.each([
    ['3 for 2', '3', '2'],
    ['1,000,000 for 1', '1000000', '1'],
  ])('accepts %s', async (_name, num, den) => {
    await click('Enter split ratio');
    await type('ibSplitNum', num);
    await type('ibSplitDen', den);
    await click('Save');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/splits');
    expect(calls[0]!.body).toEqual({ effectiveOn: '2026-12-07', ratioNum: Number(num), ratioDen: Number(den) });
    expect(changed).toBe(1);
  });

  it('says how to write a ratio that is not whole', async () => {
    await click('Enter split ratio');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('a 1.5-for-1 split is 3 new for 2 old');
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
    ['1000001 / 1', '1000001', '1'],
    ['2.5 / 1', '2.5', '1'],
  ])('refuses %s without a request', async (_name, num, den) => {
    await click('Enter split ratio');
    await type('ibSplitNum', num);
    await type('ibSplitDen', den);
    await click('Save');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe('Give two different whole numbers from 1 to 1,000,000.');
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

  it.each([
    ['correction-date-in-future', 'The date is after today (New York time).'],
    ['ib-split-recorded', 'A split is already recorded for that day. Answer that one.'],
  ])('words the refusal %s of a split and keeps the dialog open', async (code, text) => {
    post.status = 422;
    post.json = { error: code };
    await click('Enter split ratio');
    await click('Save');
    expect(alertText()).toBe(text);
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
