// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { SplitDecisionDto } from '../api.splitcalendar';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { notSeen, pricesChanged, ratiosDiffer } from '../testing/splitCalendar';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SplitDecisions } = await import('./SplitDecisions');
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

describe('SplitDecisions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let decide: Route;
  let restart: Route;
  let calls: FetchCalls;
  let changed = 0;
  let decided: [number, string][] = [];
  let busyNow = false;

  beforeEach(() => {
    decide = { method: 'POST', url: '/decision', json: { ok: true } };
    restart = { method: 'POST', url: '/api/price-bars/QID/restart', json: { ok: true } };
    calls = installFetchStub([decide, restart]);
    changed = 0;
    decided = [];
    busyNow = false;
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

  const render = async (decisions: SplitDecisionDto[], lang?: 'ko') => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () => root.render(d(LangProvider, null, d(SplitDecisions, { decisions, busy: busyNow, decide: async (id: number, action: string) => { decided.push([id, action]); }, onChanged: () => { changed += 1; } }))));
    await flush();
  };
  const item = (id: string) => container.querySelector(`[data-testid="${id}"]`)!;
  const itemText = (id: string) => item(id).querySelector('[data-decision-text]')?.textContent;
  const buttonsOf = (id: string) => [...item(id).querySelectorAll('button')].map((b) => b.textContent);
  const press = async (id: string, label: string) => {
    const b = [...item(id).querySelectorAll('button')].find((x) => x.textContent === label)!;
    await act(async () => b.click());
    await flush();
  };
  const dialog = () => document.querySelector('[role="dialog"]');
  const dialogButton = (label: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!;

  it('renders nothing when there is no decision', async () => {
    await render([]);
    expect(container.textContent).toBe('');
  });

  it('is titled "Needs your decision", with the three kinds in the order given', async () => {
    await render([pricesChanged(), notSeen(), ratiosDiffer()]);
    expect(container.querySelector('h2')?.textContent).toBe('Needs your decision');
    expect([...container.querySelectorAll('[data-testid^="decision-"]')].map((e) => e.getAttribute('data-testid'))).toEqual([
      'decision-prices-changed-QID', 'decision-not-seen-8', 'decision-ratios-differ-9',
    ]);
  });

  it('prices changed: the figures with the New York date and the factor, and the one button "Start again"', async () => {
    await render([pricesChanged()]);
    const id = 'decision-prices-changed-QID';
    expect(itemText(id)).toBe('QID: since 2026-12-01, 118 of 120 candles came back at ×0.50.');
    expect(item(id).querySelector('[data-decision-context]')).toBeNull();
    expect(buttonsOf(id)).toEqual(['Start again']);
  });

  it('prices changed with no figures says that the provider\'s prices changed', async () => {
    await render([pricesChanged({ compared: null, differed: null, factorPpm: null })]);
    expect(itemText('decision-prices-changed-QID')).toBe("QID: since 2026-12-01, the provider's prices changed.");
  });

  it('prices changed with a calendar entry near it names the entry; with a recorded split it names that', async () => {
    await render([
      pricesChanged({ context: { kind: 'calendar', entryId: 7, effectiveOn: '2026-12-03', numerator: 3, denominator: 2 } }),
      pricesChanged({ ticker: 'LAG', context: { kind: 'lagging', effectiveOn: '2026-12-04', numerator: 1, denominator: 10 } }),
    ]);
    expect(item('decision-prices-changed-QID').querySelector('[data-decision-context]')?.textContent).toBe(
      'The split calendar lists 3-for-2 for 2026-12-03; the provider has not reported it.',
    );
    expect(item('decision-prices-changed-LAG').querySelector('[data-decision-context]')?.textContent).toBe(
      "A 1-for-10 split is recorded for 2026-12-04; the provider's candles have not followed.",
    );
  });

  it('a lagging context with restartedOn reads contextLaggingRestarted with {ratio}, {date}, {restarted}', async () => {
    const lagging = pricesChanged({
      ticker: 'LAG', context: { kind: 'lagging', effectiveOn: '2026-12-04', numerator: 1, denominator: 10, restartedOn: '2026-12-02' },
    });
    await render([lagging]);
    expect(item('decision-prices-changed-LAG').querySelector('[data-decision-context]')?.textContent).toBe(
      'A 1-for-10 split is recorded for 2026-12-04, and this ticker\'s candles were started again on 2026-12-02, before it: the candles fetched then may have been adjusted twice.',
    );
    await act(async () => root.unmount());
    root = createRoot(container);
    await render([lagging], 'ko');
    expect(item('decision-prices-changed-LAG').querySelector('[data-decision-context]')?.textContent).toBe(
      '2026-12-04 분할(1대 10 분할)이 기록되어 있는데, 이 종목의 캔들은 그보다 앞선 2026-12-02에 다시 시작되었습니다. 그때 가져온 캔들은 두 번 조정되었을 수 있습니다.',
    );
  });

  it('not seen: names the entry, and has "Keep watching" and "Dismiss"', async () => {
    await render([notSeen()]);
    expect(itemText('decision-not-seen-8')).toBe(
      'QID: the split calendar listed 2-for-1 for 2026-12-01; the price provider shows neither a report nor a price change.',
    );
    expect(buttonsOf('decision-not-seen-8')).toEqual(['Keep watching', 'Dismiss']);
  });

  it('not seen with a ratio that could not be read shows the text as given, in quotes', async () => {
    await render([notSeen({ numerator: null, denominator: null, ratioText: 'Special' })]);
    expect(itemText('decision-not-seen-8')).toBe(
      'QID: the split calendar listed "Special" for 2026-12-01; the price provider shows neither a report nor a price change.',
    );
  });

  it('not seen after a restart: says the candles were started again on that day, with the same buttons', async () => {
    await render([notSeen({}, '2026-11-30')]);
    expect(itemText('decision-not-seen-8')).toBe(
      "QID: the split calendar listed 2-for-1 for 2026-12-01; the price provider has not reported it. Its prices changed and this ticker's candles were started again on 2026-11-30.",
    );
    expect(buttonsOf('decision-not-seen-8')).toEqual(['Keep watching', 'Dismiss']);
  });

  it('not seen after a restart is worded in Korean', async () => {
    await render([notSeen({}, '2026-11-30')], 'ko');
    expect(itemText('decision-not-seen-8')).toBe(
      'QID: 분할 일정에 2026-12-01자 2대 1 분할 항목이 올라 있었지만, 가격 제공처는 이를 보고하지 않았습니다. 가격이 바뀌어 2026-11-30에 이 티커의 캔들을 다시 시작했습니다.',
    );
  });

  it('ratios differ: both ratios, what is recorded and what to check, and one button "OK"', async () => {
    await render([ratiosDiffer()]);
    expect(itemText('decision-ratios-differ-9')).toBe(
      'ABC: the split calendar lists 3-for-2 for 2026-12-01; the provider reported 2-for-1, which is what is recorded. Check the shares of your runs on this ticker.',
    );
    expect(buttonsOf('decision-ratios-differ-9')).toEqual(['OK']);
  });

  it('is worded in Korean', async () => {
    await render([
      pricesChanged({ context: { kind: 'calendar', entryId: 7, effectiveOn: '2026-12-03', numerator: 3, denominator: 2 } }),
      notSeen(),
      ratiosDiffer(),
    ], 'ko');
    expect(container.querySelector('h2')?.textContent).toBe('결정이 필요한 항목');
    expect(itemText('decision-prices-changed-QID')).toBe('QID: 2026-12-01부터 캔들 120개 중 118개가 ×0.50 가격으로 돌아왔습니다.');
    expect(item('decision-prices-changed-QID').querySelector('[data-decision-context]')?.textContent).toBe(
      '분할 일정에 2026-12-03자 3대 2 분할 항목이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다.',
    );
    expect(buttonsOf('decision-prices-changed-QID')).toEqual(['다시 시작']);
    expect(itemText('decision-not-seen-8')).toBe(
      'QID: 분할 일정에 2026-12-01자 2대 1 분할 항목이 올라 있었지만, 가격 제공처는 보고도 가격 변동도 보여 주지 않습니다.',
    );
    expect(buttonsOf('decision-not-seen-8')).toEqual(['계속 지켜보기', '무시']);
    expect(itemText('decision-ratios-differ-9')).toBe(
      'ABC: 분할 일정에는 2026-12-01자 3대 2 분할 항목이 올라 있지만, 가격 제공처가 보고한 2대 1 분할 기록이 있고, 기록된 것은 이쪽입니다. 이 티커를 쓰는 런의 주식 수를 확인하세요.',
    );
    expect(buttonsOf('decision-ratios-differ-9')).toEqual(['확인']);
  });

  it.each([
    ['Dismiss', 'dismiss'],
    ['Keep watching', 'watch'],
  ])('"%s" asks the page to send %s for the entry, and sends nothing itself', async (label, action) => {
    await render([notSeen()]);
    await press('decision-not-seen-8', label);
    expect(decided).toEqual([[8, action]]);
    expect(calls).toHaveLength(0);
  });

  it('"OK" asks for ack for the entry', async () => {
    await render([ratiosDiffer()]);
    await press('decision-ratios-differ-9', 'OK');
    expect(decided).toEqual([[9, 'ack']]);
  });

  it('every button is off while the page says a request runs, "Start again" included', async () => {
    busyNow = true;
    await render([pricesChanged(), notSeen(), ratiosDiffer()]);
    const all = [...container.querySelectorAll('button')] as HTMLButtonElement[];
    expect(all).toHaveLength(4);
    expect(all.every((b) => b.disabled)).toBe(true);
  });

  it('shows no note or error of its own: the page owns them', async () => {
    await render([notSeen()]);
    expect(container.querySelector('[data-decisions-note]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('"Start again" opens the confirmation dialog for the ticker; Cancel closes it and sends nothing', async () => {
    await render([pricesChanged()]);
    expect(dialog()).toBeNull();
    await press('decision-prices-changed-QID', 'Start again');
    expect(dialog()?.textContent).toContain('Start QID again?');
    await act(async () => dialogButton('Cancel').click());
    await flush();
    expect(dialog()).toBeNull();
    expect(calls).toHaveLength(0);
    expect(changed).toBe(0);
  });

  it('the dialog\'s confirm posts the restart once, closes the dialog and says that the lists are to be read again', async () => {
    await render([pricesChanged()]);
    await press('decision-prices-changed-QID', 'Start again');
    await act(async () => dialogButton('Delete and start again').click());
    await flush();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/price-bars/QID/restart']]);
    expect(dialog()).toBeNull();
    expect(changed).toBe(1);
  });

  it('a stop that has an explanation by now (409 explained): the dialog says so, and the lists are read again while it stays open', async () => {
    restart.status = 409;
    restart.json = { error: 'explained' };
    await render([pricesChanged()]);
    await press('decision-prices-changed-QID', 'Start again');
    await act(async () => dialogButton('Delete and start again').click());
    await flush();
    expect(dialog()?.textContent).toContain('This stop now has an explanation; there is nothing to decide.');
    expect(changed).toBe(1);
    await render([]);
    expect(dialog()).not.toBeNull();
    await act(async () => dialogButton('Close').click());
    await flush();
    expect(dialog()).toBeNull();
  });
});
