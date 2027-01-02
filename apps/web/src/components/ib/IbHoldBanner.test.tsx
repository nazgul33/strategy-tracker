// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDto } from '../../api.ib.types';
import type { OpenSplitDto } from '../../api.splitpause.types';
import { lookup } from '../../i18n/catalog';
import { alertText, byId, inputByTestId, setInputValue } from '../../testing/dom';
import { flush } from '../../testing/flush';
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

const HELD: IbRunDto = { ...IB_RUN, status: 'paused', pauseCause: 'split' };
const JUMP_TEXT =
  'A price check compared SOXL $60.00 (close of 2026-12-04) with $30.00 (2026-12-07). That fits a split of 2 for 1. It can also be a real fall. Look at your share count at the broker.';
const MISSING: OpenSplitDto = { ...IB_SPLIT_HOLD, found: 'missing', seen: null };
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

  const mount = async (run: IbRunDto, hold: OpenSplitDto | null) => {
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

  it('says the run is paused for a split that is not answered and shows the two prices', () => {
    expect(byId('splitPauseLine')!.textContent).toBe('Paused: a split, not answered');
    expect(byId('ibHoldText')!.textContent).toBe(JUMP_TEXT);
    expect(byId('ibHoldAsk')!.textContent).toBe('Enter the split, or answer "no split".');
    for (const text of ['Enter split ratio', 'Fix shares and price', 'No split']) expect(findButton(text)).toBeDefined();
    expect(findButton('Resume')).toBeUndefined();
  });

  it('missing closes are worded with the ticker', async () => {
    await mount(HELD, MISSING);
    expect(byId('ibHoldText')!.textContent).toBe('The last closes of SOXL are missing. That happens around a split.');
    expect(findButton('No split')).toBeDefined();
  });

  it('shows nothing without an open split', async () => {
    await mount({ ...IB_RUN }, null);
    expect(byId('ibHoldBanner')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('enters the split pre-filled from the suggestion and reloads', async () => {
    await click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('2');
    expect(inputByTestId('ibSplitDen').value).toBe('1');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('a 1.5-for-1 split is 3 new for 2 old');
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

  it('dates both dialogs on the split day, the split one starting empty when nothing suggests a ratio', async () => {
    await mount(HELD, MISSING);
    await click('Enter split ratio');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('');
    expect(inputByTestId('ibSplitDen').value).toBe('');
    await click('Cancel');
    await click('Fix shares and price');
    expect(inputByTestId('ibManualDate').value).toBe('2026-12-07');
  });

  it.each([
    ['1 / 1', '1', '1'],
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

  it.each([
    ['shares', 'ibManualShares', '0', 'manualInvalidQty'],
    ['shares as text', 'ibManualShares', '1.5', 'manualInvalidQty'],
    ['a price of 0', 'ibManualAvg', '0', 'manualInvalidPrice'],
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

  it('asks before "No split", then posts a none correction of the shown split\'s day', async () => {
    await click('No split');
    await click('Cancel');
    expect(calls).toHaveLength(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await click('No split');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Mark this as a false alarm? The books stay unchanged, and a run the split paused resumes.',
    );
    expect(calls).toHaveLength(0);
    await click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'none', effectiveOn: '2026-12-07' } }]);
    expect(changed).toBe(1);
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
    expect(changed).toBe(2);
  });
});
