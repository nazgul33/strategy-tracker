// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { accountsList, accountsRoute, brokerAccount } from '../../testing/brokerAccounts';
import { byId } from '../../testing/dom';
import { holdNext } from '../../testing/holdFetch';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { AccountsSection } = await import('./AccountsSection');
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

const CHECKED_AT = '2026-12-21T14:30:00.000Z';
const OK = { ok: true, accountNumber: 'unchecked', usdOrderable: '123456700', holdings: 2, prices: 'delayed' };

describe('AccountsSection', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let gets: string[];
  let list: Route;
  let test: Route;
  let del: Route;

  beforeEach(() => {
    list = accountsRoute();
    test = { method: 'POST', url: '/api/broker/accounts/3/test', json: { check: { ...OK }, checkedAt: CHECKED_AT } };
    del = { method: 'DELETE', url: '/api/broker/accounts/3', json: { ok: true } };
    calls = installFetchStub([test, del, list]);
    gets = [];
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') gets.push(String(input));
      return inner(input, init);
    }) as typeof fetch;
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

  const render = async () => {
    await act(async () => root.render(d(LangProvider, null, d(AccountsSection))));
    await flush();
  };
  const click = async (id: string) => {
    await act(async () => byId(id)!.click());
    await flush();
  };
  const text = (id: string) => byId(id)?.textContent;

  it('lists accounts with their last check', async () => {
    list.json = accountsList({ accounts: [brokerAccount({ lastCheck: { ok: false, reason: 'login', code: 'EGW00103', detail: 'bad key' }, lastCheckAt: CHECKED_AT }), brokerAccount({ id: 4, nickname: 'Second' })] });
    await render();
    expect(text('account-3')).toBe('Main US · Meritz · ****5678');
    expect(text('account-check-3')).toBe('Login refusedEGW00103: bad keyTested 2026-12-21 09:30 ET');
    expect(text('account-4')).toBe('Second · Meritz · ****5678');
    expect(text('account-check-4')).toBe('Not tested yet');
    expect(container.textContent).toContain('Secrets are stored encrypted and never shown again.');
    for (const id of ['account-test-3', 'account-edit-3', 'account-remove-3']) expect((byId(id) as HTMLButtonElement).disabled).toBe(false);
    expect(byId('accounts-add')).not.toBeNull();
  });

  it('says so when there is no account', async () => {
    list.json = accountsList({ accounts: [] });
    await render();
    expect(container.textContent).toContain('No accounts yet.');
  });

  it('no key: the note replaces Add, and Test and Edit are off while Remove is not', async () => {
    list.json = accountsList({ storable: false });
    await render();
    expect(container.textContent).toContain('Accounts cannot be stored: set BROKER_SECRET_KEY on the server and restart it.');
    expect(byId('accounts-add')).toBeNull();
    expect((byId('account-test-3') as HTMLButtonElement).disabled).toBe(true);
    expect((byId('account-edit-3') as HTMLButtonElement).disabled).toBe(true);
    expect((byId('account-remove-3') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Test posts and shows the new check', async () => {
    await render();
    expect(text('account-check-3')).toBe('Not tested yet');
    await click('account-test-3');
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/broker/accounts/3/test']]);
    expect(text('account-check-3')).toBe('Account number not checked until the first order notice · USD available $12,345.67 · 2 holdings · Live prices delayedTested 2026-12-21 09:30 ET');
  });

  it('a Test the server refuses shows its words', async () => {
    test.status = 409;
    test.json = { error: 'broker-key-missing' };
    await render();
    await click('account-test-3');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('BROKER_SECRET_KEY is not set on the server.');
  });

  it('Remove asks, then deletes', async () => {
    await render();
    await click('account-remove-3');
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Remove Main US?');
    expect(calls).toHaveLength(0);
    list.json = accountsList({ accounts: [] });
    const before = gets.length;
    await click('account-remove-confirm');
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/broker/accounts/3']]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(gets.length).toBe(before + 1);
    expect(container.textContent).toContain('No accounts yet.');
  });

  it('Remove cancelled sends nothing', async () => {
    await render();
    await click('account-remove-3');
    await click('account-remove-cancel');
    expect(calls).toHaveLength(0);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('Remove refused while in use', async () => {
    del.status = 409;
    del.json = { error: 'account-in-use', runs: [{ id: 7, name: 'TQQQ IB' }, { id: 8, name: 'SOXL MR' }] };
    await render();
    await click('account-remove-3');
    await click('account-remove-confirm');
    expect(document.querySelector('[role="alertdialog"] [role="alert"]')?.textContent).toBe('Runs that are not closed use this account: TQQQ IB, SOXL MR');
    expect(text('account-3')).toBe('Main US · Meritz · ****5678');
  });

  it('Remove in flight ignores Escape', async () => {
    await render();
    await click('account-remove-3');
    const held = holdNext('DELETE', '/api/broker/accounts/3');
    await click('account-remove-confirm');
    const ev = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => {
      document.activeElement!.dispatchEvent(ev);
    });
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    held.release();
    await flush();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('Remove not in flight closes on Escape', async () => {
    await render();
    await click('account-remove-3');
    const ev = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => {
      document.activeElement!.dispatchEvent(ev);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
