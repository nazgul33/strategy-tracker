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
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async (edit: boolean, account = brokerAccount()) => {
    const props = {
      platforms: accountsList().platforms,
      ...(edit ? { account } : {}),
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
      expect([input.type, input.value, input.autocomplete, input.placeholder]).toEqual(['password', '', 'new-password', 'Stored. Leave empty to keep it.']);
    }
    const mac = inputByTestId('account-field-macAddress');
    expect([mac.type, mac.value]).toEqual(['text', '00-11-22-33-44-55']);
    expect(inputByTestId('account-number').placeholder).toBe('Leave empty to keep ****5678');
    expect(inputByTestId('account-number').value).toBe('');
  });

  it('on add the secret inputs are password fields with no keep placeholder, asking password managers to leave them alone; the other fields do not', async () => {
    await render(false);
    const first = inputByTestId('account-field-appKey');
    expect([first.type, first.autocomplete, first.placeholder]).toEqual(['password', 'new-password', '']);
    for (const key of ['appKey', 'appSecret']) {
      const input = inputByTestId(`account-field-${key}`);
      expect([input.getAttribute('data-1p-ignore') !== null, input.getAttribute('data-lpignore')]).toEqual([true, 'true']);
    }
    const mac = inputByTestId('account-field-macAddress');
    expect([mac.getAttribute('data-1p-ignore'), mac.getAttribute('data-lpignore'), mac.autocomplete]).toEqual([null, null, 'off']);
  });

  it.each([
    ['after a key loss the edit shows no keep placeholder on the secrets or the account number', { reason: 'secrets-unreadable', code: 'secrets', detail: '' }, '', ''],
    ['another failed check keeps the placeholders', { reason: 'login', code: 'EGW00103', detail: 'bad key' }, 'Stored. Leave empty to keep it.', 'Leave empty to keep ****5678'],
  ] as const)('%s', async (_name, check, secret, number) => {
    await render(true, brokerAccount({ lastCheck: { ok: false, ...check }, lastCheckAt: '2026-12-21T14:30:00.000Z' }));
    for (const key of ['appKey', 'appSecret']) expect(inputByTestId(`account-field-${key}`).placeholder).toBe(secret);
    expect(inputByTestId('account-number').placeholder).toBe(number);
  });

  it('a 409 secrets-unreadable names the account number and every secret', async () => {
    patch.status = 409;
    patch.json = { error: 'secrets-unreadable' };
    await render(true);
    await save();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe('The stored secrets cannot be read: enter the account number and every secret field again.');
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
});
