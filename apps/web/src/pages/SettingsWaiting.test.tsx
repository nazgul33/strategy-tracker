// What waits for the owner on Market data, said on the other sections: a count in the menu and a banner.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { Route } from '../testing/fetchStub';
import { byId } from '../testing/dom';
import { notSeen, pricesChanged, splitBoard, splitEntryRow } from '../testing/splitCalendar';
import { accountsRoute } from '../testing/brokerAccounts';
import { flush } from '../testing/flush';
import type { RefusalDto } from '../api.splitcalendar';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { App } = await import('../App');
const { DisplayZoneProvider } = await import('../displayZone');
const { LangProvider } = await import('../i18n');
const { setToken } = await import('../api');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const SETTINGS = {
  visionBaseUrl: 'http://env-host/v1', visionModel: 'env-model', digestLang: 'en', visionTimeoutSec: 60, hasVisionApiKey: false,
  defaultCostPpm: 700, barTickers: ['TQQQ'],
  inEffect: {
    visionBaseUrl: { value: 'http://env-host/v1', source: 'settings' }, visionModel: { value: 'env-model', source: 'settings' },
    visionApiKey: { source: 'none' }, digestLang: { value: 'en', source: 'settings' },
  },
};

const ROW = { ticker: 'QID', source: 'run', count30m: 5, count1h: 1, oldest30m: null, newest30m: null, state: 'ok', why: null, explanation: null, hold: null };

const refusal = (answer: RefusalDto['answer']): RefusalDto => ({
  token: 'a1b2c3d4e5f6', since: '2026-12-01T13:00:00.000Z', listed: 4, missing: 2, examples: [{ ticker: 'QID', effectiveOn: '2026-12-10' }],
  answer, answeredAt: answer === null ? null : '2026-12-02T13:00:00.000Z',
});

const TWO = splitBoard({ decisions: [notSeen(), pricesChanged()], entries: [splitEntryRow('decision', { id: 8 })] });

describe('Settings: waiting decisions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let board: Route;

  beforeEach(() => {
    board = { url: '/api/split-calendar', json: TWO };
    installFetchStub([
      { method: 'POST', url: '/decision', json: { ok: true } },
      { url: '/api/settings', json: SETTINGS },
      { url: '/api/price-bars/status', json: { tickers: [ROW] } },
      board,
      accountsRoute(),
    ]);
    setToken('test-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    setToken(null);
    localStorage.removeItem('st-lang');
    window.location.hash = '';
  });

  const open = async (hash: string) => {
    window.location.hash = hash;
    await act(async () => root.render(d(LangProvider, null, d(DisplayZoneProvider, null, d(App)))));
    await flush();
  };
  const go = async (hash: string) => {
    await act(async () => {
      window.location.hash = hash;
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
  };
  const banner = () => byId('settings-waiting-banner');
  const count = () => byId('settings-waiting')?.textContent ?? null;

  it('says "2 items need your decision." on Screenshot AI, Telegram and Accounts, with a link to Market data', async () => {
    await open('#/settings/vision');
    for (const section of ['vision', 'telegram', 'accounts']) {
      await go(`#/settings/${section}`);
      expect(banner()?.textContent).toContain('2 items need your decision.');
      const link = banner()!.querySelector('a')!;
      expect([link.getAttribute('href'), link.textContent]).toEqual(['#/settings/market', 'Open Market data']);
      expect(count()).toBe('2');
    }
  });

  it('Market data has no banner, and the menu still counts', async () => {
    await open('#/settings/market');
    expect(banner()).toBeNull();
    expect(count()).toBe('2');
  });

  it('the count sits on the Market data link, whose name includes the sentence', async () => {
    await open('#/settings/vision');
    const link = byId('settings-waiting')!.closest('a')!;
    expect(link.getAttribute('href')).toBe('#/settings/market');
    expect(link.textContent).toContain('Market data');
    expect(link.textContent).toContain('2 items need your decision.');
  });

  it('the count badge is hidden from a screen reader, the sentence says the number', async () => {
    await open('#/settings/vision');
    expect(byId('settings-waiting')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('one decision says "1 item needs your decision."', async () => {
    board.json = splitBoard({ decisions: [notSeen()] });
    await open('#/settings/vision');
    expect(banner()?.textContent).toContain('1 item needs your decision.');
    expect(count()).toBe('1');
  });

  it('an unanswered refusal counts as one', async () => {
    board.json = splitBoard({ refusal: refusal(null) });
    await open('#/settings/telegram');
    expect(banner()?.textContent).toContain('1 item needs your decision.');
    expect(count()).toBe('1');
  });

  it('an unanswered refusal adds to the decisions', async () => {
    board.json = { ...TWO, refusal: refusal(null) };
    await open('#/settings/telegram');
    expect(banner()?.textContent).toContain('3 items need your decision.');
    expect(count()).toBe('3');
  });

  it('an answered refusal ("keep" or "accept") shows no banner and no count', async () => {
    for (const answer of ['keep', 'accept'] as const) {
      board.json = splitBoard({ refusal: refusal(answer) });
      await open('#/settings/vision');
      await go('#/settings/market');
      await go('#/settings/vision');
      expect([banner(), byId('settings-waiting')]).toEqual([null, null]);
    }
  });

  it('a board that cannot be read shows no banner and no count, and Market data shows the error and the candle table', async () => {
    board.status = 500;
    board.json = { error: 'boom' };
    await open('#/settings/vision');
    expect([banner(), byId('settings-waiting')]).toEqual([null, null]);
    await go('#/settings/market');
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(byId('bars-QID')).not.toBeNull();
    expect(count()).toBeNull();
  });

  it('the count is gone after the only decision is dismissed and the board is read again', async () => {
    board.json = splitBoard({ decisions: [notSeen()], entries: [splitEntryRow('decision', { id: 8 })] });
    await open('#/settings/market');
    expect(count()).toBe('1');
    board.json = splitBoard();
    const dismiss = [...container.querySelectorAll('[data-testid="split-decisions"] button')].find((b) => b.textContent === 'Dismiss')!;
    await act(async () => (dismiss as HTMLButtonElement).click());
    await flush();
    expect(count()).toBeNull();
    await go('#/settings/vision');
    expect(banner()).toBeNull();
  });

  it('is worded in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await open('#/settings/vision');
    expect(banner()?.textContent).toContain('결정이 필요한 항목이 2개 있습니다.');
    expect(banner()!.querySelector('a')!.textContent).toBe('시장 데이터 열기');
  });
});
