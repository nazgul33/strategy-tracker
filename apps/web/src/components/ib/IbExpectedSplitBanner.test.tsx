// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExpectedSplitDto } from '../../api.ib.types';
import { inputByTestId, setInputValue } from '../../testing/dom';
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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const EXPECTED: IbExpectedSplitDto = { entryId: 7, effectiveOn: '2026-12-07', numerator: 2, denominator: 1, ratioText: '2 : 1' };
const TEXT =
  'The split calendar lists 2-for-1 for 2026-12-07 and the price provider has not reported it. No orders are sent until this is answered. They go out by themselves once the provider reports the split or you dismiss the entry, and within half an hour after you enter the split or fix shares and price (until one hour before the close).';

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
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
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
    expect(byId('ibExpectedSplitText')!.textContent).toBe(
      '분할 일정에 2026-12-07자 2대 1 분할 항목이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다. 답하기 전까지 주문을 보내지 않습니다. 가격 제공처가 분할을 보고하거나 이 항목을 무시하면 주문이 자동으로 나가고, 분할을 입력하거나 수량과 가격을 수정하면 30분 안에 나갑니다(장 마감 1시간 전까지).',
    );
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

  it('the filled-in day and ratio can be changed', async () => {
    await mount({ ...EXPECTED, numerator: 3, denominator: 2 });
    await click('Enter the split');
    expect(inputByTestId('ibSplitNum').value).toBe('3');
    expect(inputByTestId('ibSplitDen').value).toBe('2');
    await type('ibSplitDate', '2026-12-08');
    await type('ibSplitNum', '5');
    await type('ibSplitDen', '4');
    await click('Save');
    expect(calls[0]!.body).toEqual({ effectiveOn: '2026-12-08', ratioNum: 5, ratioDen: 4 });
  });

  it('a ratio that could not be read fills the day only', async () => {
    await mount({ ...EXPECTED, numerator: null, denominator: null, ratioText: 'Special' });
    await click('Enter the split');
    expect(inputByTestId('ibSplitDate').value).toBe('2026-12-07');
    expect(inputByTestId('ibSplitNum').value).toBe('');
    expect(inputByTestId('ibSplitDen').value).toBe('');
    await click('Save');
    expect(calls).toHaveLength(0);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Give two different whole numbers from 1 to 1,000,000.');
  });

  it('Cancel in the split dialog sends nothing', async () => {
    await mount(EXPECTED);
    await click('Enter the split');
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
