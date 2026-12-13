// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { elementByTestId, inputByTestId, setInputValue, textareaByTestId } from '../testing/dom';
import { splitBoard } from '../testing/splitCalendar';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SettingsPage } = await import('./Settings');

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

function selectByTestId(id: string): HTMLSelectElement {
  const el = elementByTestId(id);
  if (!(el instanceof HTMLSelectElement)) throw new Error(`[${id}] is not a select`);
  return el;
}

function setSelectValue(el: HTMLSelectElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('SettingsPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let put: Route;
  let getRoute: Route;
  let barsRoute: Route;
  const loaded = {
    visionBaseUrl: 'http://env-host/v1',
    visionModel: 'env-model',
    digestLang: 'en',
    visionTimeoutSec: 60,
    hasVisionApiKey: false,
    defaultCostPpm: 700,
    barTickers: ['TQQQ', 'SOXL', 'UPRO'],
    inEffect: {
      visionBaseUrl: { value: 'http://env-host/v1', source: 'settings' },
      visionModel: { value: 'env-model', source: 'settings' },
      visionApiKey: { source: 'none' },
      digestLang: { value: 'en', source: 'settings' },
    },
  };

  beforeEach(() => {
    put = { method: 'PUT', url: '/api/settings', json: { ok: true } };
    getRoute = { url: '/api/settings', json: loaded };
    barsRoute = { url: '/api/price-bars/status', json: { tickers: [] } };
    stub = installFetchStub([put, getRoute, barsRoute, { url: '/api/split-calendar', json: splitBoard() }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async () => {
    await act(async () => root.render(d(SettingsPage)));
    await flush();
  };
  const save = async () => {
    const form = container.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
  };

  it('shows the stored time limit and saves a changed one', async () => {
    await render();
    const field = inputByTestId('visionTimeoutSec');
    expect(field.value).toBe('60');
    expect([field.type, field.min, field.max, field.step]).toEqual(['number', '5', '240', '1']);
    expect(container.textContent).toContain('Vision read time limit (seconds)');
    expect(container.textContent).toContain('5 to 240. Applies to the next screenshot, on the web and on Telegram.');

    await act(async () => setInputValue(field, '90'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]).toMatchObject({ method: 'PUT', url: '/api/settings' });
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 90 });
    expect(container.textContent).toContain('Settings saved.');
  });

  it('changing only the time limit sends only the time limit', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 90 });
  });

  it('changing only the model sends only the model', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionModel'), 'other-model'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionModel: 'other-model' });
  });

  it('changing only the digest language sends only the language', async () => {
    await render();
    await act(async () => setSelectValue(selectByTestId('digestLang'), 'ko'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ digestLang: 'ko' });
  });

  it('typing only a key sends only the key', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionApiKey'), 'k-123'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionApiKey: 'k-123' });
  });

  it('saving with nothing changed sends no request and still says saved', async () => {
    await render();
    await save();
    expect(stub).toHaveLength(0);
    expect(container.textContent).toContain('Settings saved.');
  });

  it('a field changed and then put back is not sent', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionModel'), 'x'));
    await act(async () => setInputValue(inputByTestId('visionModel'), 'env-model'));
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 90 });
  });

  it('after a save the new values are the baseline', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    getRoute.json = { ...loaded, visionTimeoutSec: 90 };
    await save();
    expect(stub).toHaveLength(1);
    expect(inputByTestId('visionTimeoutSec').value).toBe('90');
    await save();
    expect(stub).toHaveLength(1);
  });

  it('leaves validation to the app: the form is noValidate and an out-of-range value is sent as typed', async () => {
    await render();
    expect(container.querySelector('form')!.noValidate).toBe(true);
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '3'));
    await save();
    expect(stub).toHaveLength(1);
    expect(stub[0]).toMatchObject({ method: 'PUT', url: '/api/settings' });
    expect(stub[0]!.body).toEqual({ visionTimeoutSec: 3 });
  });

  it('a refused value shows the range message and keeps what was typed', async () => {
    put.status = 400;
    put.json = { error: 'invalid visionTimeoutSec' };
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '3'));
    await save();
    expect(container.textContent).toContain('Enter a whole number of seconds from 5 to 240.');
    expect(container.textContent).not.toContain('Settings saved.');
    expect(inputByTestId('visionTimeoutSec').value).toBe('3');
    expect(elementByTestId('visionTimeoutSec')).toBeTruthy();
  });

  describe('the extra tickers for price candles', () => {
    it('shows the stored list joined by a comma and saves the text as typed', async () => {
      await render();
      const field = textareaByTestId('barTickers');
      expect(field.value).toBe('TQQQ, SOXL, UPRO');
      expect(container.textContent).toContain('Extra tickers for price candles');
      expect(container.textContent).toContain('Up to 20 tickers, separated by commas, spaces or line breaks. Tickers of active and paused runs are collected anyway.');

      await act(async () => setInputValue(field, 'tqqq, soxl upro'));
      getRoute.json = { ...loaded, barTickers: ['TQQQ', 'SOXL', 'UPRO'] };
      await save();
      expect(stub).toHaveLength(1);
      expect(stub[0]!.body).toEqual({ barTickers: 'tqqq, soxl upro' });
      expect(textareaByTestId('barTickers').value).toBe('TQQQ, SOXL, UPRO');
      expect(container.textContent).toContain('Settings saved.');
    });

    it('is a textarea of two rows, and a paste with line breaks is sent with them', async () => {
      await render();
      const field = textareaByTestId('barTickers');
      expect(field.getAttribute('rows')).toBe('2');
      await act(async () => setInputValue(field, 'tqqq\nsoxl\nupro'));
      expect(textareaByTestId('barTickers').value).toBe('tqqq\nsoxl\nupro');
      getRoute.json = { ...loaded, barTickers: ['TQQQ', 'SOXL', 'UPRO'] };
      await save();
      expect(stub[0]!.body).toEqual({ barTickers: 'tqqq\nsoxl\nupro' });
    });

    it('the list a save stored is what the field shows next, and clearing it sends an empty text', async () => {
      await render();
      await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
      getRoute.json = { ...loaded, barTickers: ['SPY'] };
      await save();
      expect(textareaByTestId('barTickers').value).toBe('SPY');
      await act(async () => setInputValue(textareaByTestId('barTickers'), ''));
      getRoute.json = { ...loaded, barTickers: [] };
      await save();
      expect(stub.map((c) => c.body)).toEqual([{ barTickers: 'spy' }, { barTickers: '' }]);
      expect(textareaByTestId('barTickers').value).toBe('');
    });

    it('is sent only when it changed, and not when put back', async () => {
      await render();
      await act(async () => setInputValue(inputByTestId('visionModel'), 'other-model'));
      await save();
      expect(stub[0]!.body).toEqual({ visionModel: 'other-model' });
      stub.reset();
      await act(async () => setInputValue(textareaByTestId('barTickers'), 'AAA'));
      await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQQQ, SOXL, UPRO'));
      await save();
      expect(stub).toHaveLength(0);
    });

    it('a refused list is worded, keeps what was typed and does not reload the table', async () => {
      put.status = 400;
      put.json = { error: 'invalid barTickers' };
      await render();
      await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQ QQ$'));
      barsRoute.json = { tickers: [{ ticker: 'NEW', source: 'owner', count30m: 1, count1h: 0, oldest30m: null, newest30m: null, state: 'ok' }] };
      await save();
      expect(container.textContent).toContain('Use up to 20 tickers of 1 to 10 letters, digits, "." and "-", separated by commas.');
      expect(container.textContent).not.toContain('Settings saved.');
      expect(textareaByTestId('barTickers').value).toBe('TQ QQ$');
      expect(container.textContent).not.toContain('NEW');
    });

    it('the table loads with the page and again after a save', async () => {
      await render();
      expect(container.textContent).toContain('No ticker is collected yet.');
      barsRoute.json = { tickers: [{ ticker: 'SPY', source: 'owner', count30m: 12, count1h: 3, oldest30m: null, newest30m: null, state: 'backfilling' }] };
      await act(async () => setInputValue(textareaByTestId('barTickers'), 'spy'));
      getRoute.json = { ...loaded, barTickers: ['SPY'] };
      await save();
      expect(container.textContent).toContain('SPY');
      expect(container.textContent).toContain('Filling in history');
      expect(container.textContent).not.toContain('No ticker is collected yet.');
    });

    it('a table that cannot be loaded shows an error note and the rest of the page still works', async () => {
      barsRoute.status = 500;
      barsRoute.json = { error: 'boom' };
      await render();
      expect(container.querySelector('[role="alert"]')).toBeTruthy();
      await act(async () => setInputValue(inputByTestId('visionModel'), 'other-model'));
      await save();
      expect(stub[0]!.body).toEqual({ visionModel: 'other-model' });
      expect(container.textContent).toContain('Settings saved.');
    });
  });
});
