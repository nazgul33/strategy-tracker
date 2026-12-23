// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { holdNext } from '../../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { useSettingsForm } = await import('./useSettingsForm');
type SettingsForm = import('./useSettingsForm').SettingsForm;

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const loaded = {
  visionBaseUrl: '',
  visionModel: 'm',
  digestLang: 'en',
  visionTimeoutSec: 60,
  hasVisionApiKey: true,
  defaultCostPpm: 700,
  barTickers: ['TQQQ'],
  inEffect: {
    visionBaseUrl: { value: null, source: 'none' },
    visionModel: { value: 'm', source: 'settings' },
    visionApiKey: { source: 'settings' },
    digestLang: { value: 'en', source: 'settings' },
  },
};

describe('useSettingsForm', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let put: Route;
  let form: SettingsForm;
  let saved: number;

  function Probe() {
    form = useSettingsForm(() => {
      saved += 1;
    });
    return null;
  }

  beforeEach(async () => {
    saved = 0;
    put = { method: 'PUT', url: '/api/settings', json: { ok: true } };
    stub = installFetchStub([put, { url: '/api/settings', json: loaded }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(Probe)));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const type = (field: Parameters<SettingsForm['set']>[0], value: string) => act(async () => form.set(field, value));
  const run = async (fn: () => Promise<void>) => {
    await act(async () => {
      await fn();
    });
    await flush();
  };

  it('shows the saved values once the settings are loaded', () => {
    expect(form.values).toMatchObject({ visionModel: 'm', visionTimeoutSec: '60', digestLang: 'en', barTickers: 'TQQQ', visionApiKey: '' });
  });

  it('saves one group and leaves the drafts of the others', async () => {
    await type('visionModel', 'b');
    await type('digestLang', 'ko');
    await type('barTickers', 'spy');
    await run(() => form.save('vision'));
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionModel: 'b' });
    expect(form.values.digestLang).toBe('ko');
    expect(form.values.barTickers).toBe('spy');
    expect(form.dirty('vision')).toBe(false);
    expect(form.dirty('telegram')).toBe(true);
    expect(form.status('vision').notice).toBe('Settings saved.');
    expect(saved).toBe(1);
  });

  it('keeps every draft and words the error of the failed group only', async () => {
    put.status = 500;
    put.json = { error: 'boom' };
    await type('visionModel', 'b');
    await type('digestLang', 'ko');
    await run(() => form.save('vision'));
    expect(form.values.visionModel).toBe('b');
    expect(form.values.digestLang).toBe('ko');
    expect(form.dirty('vision')).toBe(true);
    expect(form.status('vision').error).toBeTruthy();
    expect(form.status('telegram').error).toBeNull();
    expect(saved).toBe(0);
  });

  it('keeps a value typed while the save ran', async () => {
    await type('visionModel', 'a');
    const held = holdNext('PUT', '/api/settings');
    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = form.save('vision');
    });
    await type('visionModel', 'b');
    await act(async () => {
      held.release();
      await pending;
    });
    await flush();
    expect(form.values.visionModel).toBe('b');
    expect(form.dirty('vision')).toBe(true);
  });

  it('sends one request at a time for all groups', async () => {
    await type('visionModel', 'a');
    await type('digestLang', 'ko');
    const held = holdNext('PUT', '/api/settings');
    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = form.save('vision');
    });
    expect(form.busy).toBe('vision');
    await run(() => form.save('telegram'));
    await run(() => form.removeKey());
    expect(stub).toHaveLength(0);
    await act(async () => {
      held.release();
      await pending;
    });
    await flush();
    expect(stub).toHaveLength(1);
    expect(form.busy).toBeNull();
  });

  it('sends nothing for a group without a change', async () => {
    await run(() => form.save('tickers'));
    expect(stub).toHaveLength(0);
    expect(form.status('tickers').notice).toBeNull();
  });

  it('discards the group only', async () => {
    put.status = 500;
    put.json = { error: 'boom' };
    await type('visionModel', 'b');
    await type('digestLang', 'ko');
    await run(() => form.save('vision'));
    await act(async () => form.discard('vision'));
    expect(form.values.visionModel).toBe('m');
    expect(form.values.digestLang).toBe('ko');
    expect(form.status('vision').error).toBeNull();
  });

  it('clears the notice and the error of the field\'s group only', async () => {
    await type('visionModel', 'b');
    await type('digestLang', 'ko');
    await run(() => form.save('vision'));
    await run(() => form.save('telegram'));
    expect(form.status('vision').notice).not.toBeNull();
    expect(form.status('telegram').notice).not.toBeNull();
    await type('digestLang', 'en');
    expect(form.status('telegram').notice).toBeNull();
    expect(form.status('vision').notice).not.toBeNull();
  });

  it('typing clears the error of the field\'s group and leaves the other group\'s error', async () => {
    put.status = 500;
    put.json = { error: 'boom' };
    await type('visionModel', 'b');
    await type('digestLang', 'ko');
    await run(() => form.save('vision'));
    await run(() => form.save('telegram'));
    expect(form.status('vision').error).toBeTruthy();
    expect(form.status('telegram').error).toBeTruthy();
    await type('digestLang', 'en');
    expect(form.status('telegram').error).toBeNull();
    expect(form.status('vision').error).toBeTruthy();
  });

  it('clearNotices drops the notices and keeps the errors', async () => {
    await type('visionModel', 'b');
    await run(() => form.save('vision'));
    put.status = 500;
    put.json = { error: 'boom' };
    await type('digestLang', 'ko');
    await run(() => form.save('telegram'));
    await act(async () => form.clearNotices());
    expect(form.status('vision').notice).toBeNull();
    expect(form.status('telegram').error).toBeTruthy();
  });

  it('removes the saved key and keeps the other drafts', async () => {
    await type('barTickers', 'spy');
    await run(() => form.removeKey());
    expect(stub).toHaveLength(1);
    expect(stub[0]!.body).toEqual({ visionApiKey: null });
    expect(form.values.barTickers).toBe('spy');
    expect(form.status('vision').notice).toBe('Saved key removed.');
  });

  it('words a refused ticker list and a refused timeout', async () => {
    put.status = 400;
    put.json = { error: 'invalid barTickers' };
    await type('barTickers', 'TQ QQ$');
    await run(() => form.save('tickers'));
    expect(form.status('tickers').error).toContain('Use up to 20 tickers');
    put.json = { error: 'invalid visionTimeoutSec' };
    await type('visionTimeoutSec', '3');
    await run(() => form.save('vision'));
    expect(form.status('vision').error).toBe('Enter a whole number of seconds from 5 to 240.');
  });
});
