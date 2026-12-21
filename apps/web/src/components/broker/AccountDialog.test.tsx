// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { accountsList, brokerAccount } from '../../testing/brokerAccounts';
import { byId, inputByTestId, setInputValue } from '../../testing/dom';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { AccountDialog } = await import('./AccountDialog');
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

describe('AccountDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let post: Route;
  let patch: Route;
  let closed = 0;
  let saved = 0;

  beforeEach(() => {
    post = { method: 'POST', url: '/api/broker/accounts', status: 201, json: brokerAccount() };
    patch = { method: 'PATCH', url: '/api/broker/accounts/3', json: brokerAccount() };
    calls = installFetchStub([post, patch]);
    closed = 0;
    saved = 0;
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

  const render = async (edit: boolean, lang?: 'ko') => {
    if (lang) localStorage.setItem('st-lang', lang);
    const props = {
      platforms: accountsList().platforms,
      ...(edit ? { account: brokerAccount() } : {}),
      onClose: () => { closed += 1; },
      onSaved: () => { saved += 1; },
    };
    await act(async () => root.render(d(LangProvider, null, d(AccountDialog, props))));
    await flush();
  };
  const type = async (id: string, value: string) => {
    await act(async () => setInputValue(inputByTestId(id), value));
  };
  const save = async () => {
    await act(async () => byId('account-save')!.click());
    await flush();
  };

  it('add sends every field', async () => {
    await render(false);
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Add account');
    expect((byId('account-platform') as HTMLSelectElement).value).toBe('meritz');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Meritz');
    await type('account-nickname', 'Main US');
    await type('account-number', '1234-5678');
    await type('account-field-appKey', 'K');
    await type('account-field-appSecret', 'S');
    await type('account-field-macAddress', 'M');
    await save();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/broker/accounts']]);
    expect(calls[0]!.body).toEqual({ nickname: 'Main US', platform: 'meritz', accountNumber: '1234-5678', credentials: { appKey: 'K', appSecret: 'S', macAddress: 'M' } });
    expect([closed, saved]).toEqual([1, 1]);
  });

  it('edit leaves blank secrets out', async () => {
    await render(true);
    expect(byId('account-platform')).toBeNull();
    await type('account-nickname', 'Main');
    await save();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['PATCH', '/api/broker/accounts/3']]);
    expect(calls[0]!.body).toEqual({ nickname: 'Main', credentials: {} });
    expect([closed, saved]).toEqual([1, 1]);
  });

  it('edit sends a field that was typed and differs, and a new account number', async () => {
    await render(true);
    await type('account-field-appSecret', 'NEW');
    await type('account-field-macAddress', 'AA-BB');
    await type('account-number', '99998888');
    await save();
    expect(calls[0]!.body).toEqual({ nickname: 'Main US', accountNumber: '99998888', credentials: { appSecret: 'NEW', macAddress: 'AA-BB' } });
  });

  it('secret inputs are password fields with no value on edit', async () => {
    await render(true);
    for (const key of ['appKey', 'appSecret']) {
      const input = inputByTestId(`account-field-${key}`);
      expect([input.type, input.value, input.autocomplete, input.placeholder]).toEqual(['password', '', 'off', 'Stored. Leave empty to keep it.']);
    }
    const mac = inputByTestId('account-field-macAddress');
    expect([mac.type, mac.value]).toEqual(['text', '00-11-22-33-44-55']);
    expect(inputByTestId('account-number').placeholder).toBe('Leave empty to keep ****5678');
    expect(inputByTestId('account-number').value).toBe('');
  });

  it('on add the secret inputs are password fields with no keep placeholder', async () => {
    await render(false);
    const input = inputByTestId('account-field-appKey');
    expect([input.type, input.autocomplete, input.placeholder]).toEqual(['password', 'off', '']);
  });

  it('a refusal stays in the dialog', async () => {
    post.status = 409;
    post.json = { error: 'nickname-taken' };
    await render(false);
    await type('account-nickname', 'Main US');
    await save();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe('Another account has this nickname.');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect([closed, saved]).toEqual([0, 0]);
    expect((byId('account-save') as HTMLButtonElement).disabled).toBe(false);
  });

  it('is worded in Korean', async () => {
    await render(true, 'ko');
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Main US 수정');
    expect(inputByTestId('account-number').placeholder).toBe('비워 두면 ****5678을(를) 유지합니다');
  });
});
