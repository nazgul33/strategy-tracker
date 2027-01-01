// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExpectedSplitDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { ratioWords } from '../../splitratio';
import { byId, inputByTestId, setInputValue } from '../../testing/dom';
import { flush } from '../../testing/flush';
import { holdNext } from '../../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbExpectedSplitBanner } = await import('./IbExpectedSplitBanner');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const EXPECTED: IbExpectedSplitDto = { entryId: 7, effectiveOn: '2026-12-07', numerator: 2, denominator: 1, ratioText: '2 : 1' };
const TEXT =
  'The split calendar lists 2-for-1 for 2026-12-07 and the price provider has not reported it. No new orders are sent until this is answered. If today\'s orders have not gone out yet, they go out by themselves once the provider reports the split, and at once when you dismiss the entry, enter the split or fix shares and price (until the close).';

describe('IbExpectedSplitBanner', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let decision: Route;
  let splitPost: Route;
  let correctionPost: Route;

  const mount = async (expected: IbExpectedSplitDto | null, lang?: 'ko') => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () =>
      root.render(d(LangProvider, null, d(IbExpectedSplitBanner, { runId: 5, today: '2026-12-08', expected, onChanged: async () => void (changed += 1) }))),
    );
    await flush();
  };
  const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
  const click = async (text: string) => {
    const btn = button(text);
    if (!btn) throw new Error(`button [${text}] not found`);
    await act(async () => btn.click());
    await flush();
  };
  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const dialog = () => document.querySelector('[role="dialog"]');

  beforeEach(() => {
    decision = { method: 'POST', url: '/api/split-calendar/7/decision', json: { ok: true } };
    splitPost = { method: 'POST', url: '/api/ib/runs/5/splits', status: 201, json: { id: 1, applied: true } };
    correctionPost = { method: 'POST', url: '/api/ib/runs/5/corrections', status: 201, json: { id: 9 } };
    calls = installFetchStub([decision, splitPost, correctionPost]);
    changed = 0;
    localStorage.removeItem('st-lang');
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

  it('shows nothing without an expected split', async () => {
    await mount(null);
    expect(byId('ibExpectedSplitBanner')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('says that the calendar lists the split and that no orders are sent, with the three buttons', async () => {
    await mount(EXPECTED);
    expect(byId('ibExpectedSplitText')!.textContent).toBe(TEXT);
    expect([...byId('ibExpectedSplitBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Enter the split', 'Fix shares and price', 'The calendar is wrong: dismiss',
    ]);
  });

  it('shows a ratio that could not be read as its text, in quotes', async () => {
    await mount({ ...EXPECTED, numerator: null, denominator: null, ratioText: 'Special' });
    expect(byId('ibExpectedSplitText')!.textContent).toContain('The split calendar lists "Special" for 2026-12-07 and');
  });

  it('is worded in Korean', async () => {
    await mount(EXPECTED, 'ko');
    const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);
    expect(byId('ibExpectedSplitText')!.textContent).toBe(ko('ib.expected.text', { ratio: ratioWords(ko, EXPECTED), date: '2026-12-07' }));
    expect([...byId('ibExpectedSplitBanner')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      '분할 입력', '수량과 가격 수정', '일정이 잘못됨: 무시',
    ]);
  });

  it('"Enter the split" opens the dialog with the calendar\'s day and ratio filled in; saving enters it and says that the page is to be read again', async () => {
    await mount(EXPECTED);
    await click('Enter the split');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('2');
    expect(inputByTestId('ibSplitDen').value).toBe('1');
    await click('Save');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/splits', body: { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 } }]);
    expect(changed).toBe(1);
    expect(dialog()).toBeNull();
  });

  it('a ratio that could not be read fills the day only; Save is refused, and Cancel sends nothing', async () => {
    await mount({ ...EXPECTED, numerator: null, denominator: null, ratioText: 'Special' });
    await click('Enter the split');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('');
    expect(inputByTestId('ibSplitDen').value).toBe('');
    await click('Save');
    expect(calls).toHaveLength(0);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Give two different whole numbers from 1 to 1,000,000.');
    await click('Cancel');
    expect(dialog()).toBeNull();
    expect(calls).toHaveLength(0);
    expect(changed).toBe(0);
  });

  it('"Fix shares and price" opens the dialog dated the calendar\'s day, which cannot be changed; saving posts the fix and says that the page is to be read again', async () => {
    await mount(EXPECTED);
    await click('Fix shares and price');
    expect(inputByTestId('ibManualDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibManualDate').readOnly).toBe(true);
    await type('ibManualShares', '16');
    await type('ibManualAvg', '30.43');
    await click('Save');
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'manual', effectiveOn: '2026-12-07', shares: 16, avgPrice: '30.43' } },
    ]);
    expect(changed).toBe(1);
    expect(dialog()).toBeNull();
  });

  it('"The calendar is wrong: dismiss" posts the dismissal of the entry, once, and says that the page is to be read again', async () => {
    await mount(EXPECTED);
    await click('The calendar is wrong: dismiss');
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([['POST', '/api/split-calendar/7/decision', { action: 'dismiss' }]]);
    expect(changed).toBe(1);
  });

  it('every button is off while the dismissal runs', async () => {
    await mount(EXPECTED);
    const gate = holdNext('POST', '/decision');
    await click('The calendar is wrong: dismiss');
    const all = [...byId('ibExpectedSplitBanner')!.querySelectorAll('button')] as HTMLButtonElement[];
    expect(all.every((b) => b.disabled)).toBe(true);
    await act(async () => gate.release());
    await flush();
    expect(calls).toHaveLength(1);
    expect(changed).toBe(1);
  });

  it('a dismissal that is refused with a 409 says that this was decided already and reads the page again', async () => {
    decision.status = 409;
    decision.json = { error: 'not-open' };
    await mount(EXPECTED);
    await click('The calendar is wrong: dismiss');
    expect(byId('ibExpectedSplitNote')!.textContent).toBe('This was decided already.');
    expect(changed).toBe(1);
  });

  it('any other failure of the dismissal shows the usual error and reads nothing again', async () => {
    decision.status = 500;
    decision.json = { error: 'boom' };
    await mount(EXPECTED);
    await click('The calendar is wrong: dismiss');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('(boom)');
    expect(changed).toBe(0);
  });
});
