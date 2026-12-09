// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { holdNext } from '../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PriceBarRestartDialog } = await import('./PriceBarRestartDialog');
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

describe('PriceBarRestartDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let restart: Route;
  let calls: FetchCalls;
  let closed = 0;
  let done = 0;

  beforeEach(() => {
    restart = { method: 'POST', url: '/api/price-bars/QID/restart', json: { ok: true } };
    calls = installFetchStub([restart]);
    closed = 0;
    done = 0;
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

  const render = async (lang?: 'ko') => {
    if (lang) localStorage.setItem('st-lang', lang);
    const props = { ticker: 'QID', onClose: () => { closed += 1; }, onDone: () => { done += 1; } };
    await act(async () => root.render(d(LangProvider, null, d(PriceBarRestartDialog, props))));
    await flush();
  };
  const dialog = () => document.querySelector('[role="dialog"]');
  const button = (label: string) => [...(dialog() ?? container).querySelectorAll('button')].find((b) => b.textContent === label)!;
  const click = async (el: Element) => {
    await act(async () => (el as HTMLElement).click());
    await flush();
  };
  const escape = async () => {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush();
  };

  it('has the ticker in its title and body, and the body says what happens when the provider reports the split later', async () => {
    await render();
    expect(dialog()?.textContent).toContain('Start QID again?');
    expect(dialog()?.textContent).toContain('This deletes every stored candle of QID');
    expect(dialog()?.textContent).toContain('Use it when the provider never reports the split. If the provider reports the split later, the candles fetched from now on are left as they are.');
    expect(dialog()?.textContent).toContain('Until the candles are fetched again');
  });

  it('Cancel closes it and sends nothing', async () => {
    await render();
    await click(button('Cancel'));
    expect([closed, done]).toEqual([1, 0]);
    expect(calls).toHaveLength(0);
  });

  it('Escape cancels it while idle and sends nothing', async () => {
    await render();
    await escape();
    expect([closed, done]).toEqual([1, 0]);
    expect(calls).toHaveLength(0);
  });

  it('Confirm posts once to the ticker\'s restart route, closes the dialog and says it is done', async () => {
    await render();
    await click(button('Delete and start again'));
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/price-bars/QID/restart']]);
    expect([closed, done]).toEqual([1, 1]);
  });

  it('both buttons are off while the request runs', async () => {
    await render();
    const gate = holdNext('POST', '/restart');
    await click(button('Delete and start again'));
    const confirmButton = dialog()!.querySelector('[data-bars-restart-confirm]') as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);
    expect((dialog()!.querySelector('[data-bars-restart-cancel]') as HTMLButtonElement).disabled).toBe(true);
    await escape();
    expect(closed).toBe(0);
    await click(confirmButton);
    await act(async () => gate.release());
    await flush();
    expect(calls).toHaveLength(1);
    expect([closed, done]).toEqual([1, 1]);
  });

  it('a restart that fails for any other reason shows the usual error in the dialog and keeps it open, with the buttons back', async () => {
    restart.status = 404;
    restart.json = { error: 'not-found' };
    await render();
    await click(button('Delete and start again'));
    expect([closed, done]).toEqual([0, 0]);
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('The request failed (not-found).');
    expect((button('Cancel') as HTMLButtonElement).disabled).toBe(false);
    expect((button('Delete and start again') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a ticker that is no longer stopped (409 not-held): says nothing was deleted, offers only Close, and says the tables are to be read again', async () => {
    restart.status = 409;
    restart.json = { error: 'not-held' };
    await render();
    await click(button('Delete and start again'));
    expect(dialog()!.querySelector('[data-bars-restart-gone]')?.textContent).toBe('QID is no longer stopped; nothing was deleted.');
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
    expect([...dialog()!.querySelectorAll('button')].map((b) => b.textContent).filter((x) => x !== '✕')).toEqual(['Close']); // the dialog's own ✕ is the other way out
    expect([closed, done]).toEqual([0, 1]);
    await click(button('Close'));
    expect(closed).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it('a stop that has an explanation by now (409 explained): says there is nothing to decide, offers only Close, and says the tables are to be read again', async () => {
    restart.status = 409;
    restart.json = { error: 'explained' };
    await render();
    await click(button('Delete and start again'));
    expect(dialog()!.querySelector('[data-bars-restart-explained]')?.textContent).toBe('This stop now has an explanation; there is nothing to decide.');
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
    expect([...dialog()!.querySelectorAll('button')].map((b) => b.textContent).filter((x) => x !== '✕')).toEqual(['Close']);
    expect([closed, done]).toEqual([0, 1]);
    await click(button('Close'));
    expect(closed).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it('is worded in Korean, the two 409 lines included', async () => {
    restart.status = 409;
    restart.json = { error: 'not-held' };
    await render('ko');
    expect(dialog()?.textContent).toContain('가격 제공처가 나중에 분할을 보고하더라도, 지금부터 가져온 캔들은 그대로 둡니다.');
    await click(button('삭제하고 다시 시작'));
    expect(dialog()!.querySelector('[data-bars-restart-gone]')?.textContent).toBe('QID은(는) 더 이상 중단된 상태가 아닙니다. 삭제된 캔들은 없습니다.');
    await act(async () => root.unmount());
    root = createRoot(container);
    restart.json = { error: 'explained' };
    await render('ko');
    await click(button('삭제하고 다시 시작'));
    expect(dialog()!.querySelector('[data-bars-restart-explained]')?.textContent).toBe('이 중단에는 이제 설명이 있어 결정할 것이 없습니다.');
  });
});
