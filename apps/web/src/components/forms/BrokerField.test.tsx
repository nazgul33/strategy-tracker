// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { accountsRoute, brokerAccount } from '../../testing/brokerAccounts';
import { MAIN_US, MAIN_US_LABEL, brokerNote, brokerOptions, brokerSelect, chooseBroker } from '../../testing/brokerField';
import { byId } from '../../testing/dom';
import { installFetchStub, restoreFetch, type Route } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { BrokerField, useBrokerChoices } = await import('./BrokerField');
const { LangProvider, lookup } = await import('../../i18n');
type Choices = ReturnType<typeof useBrokerChoices>;

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('BrokerField', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let seen: Choices;

  function Harness() {
    seen = useBrokerChoices();
    return d(BrokerField, { accounts: seen.accounts, choice: seen.choice, onChange: seen.setChoice, loading: seen.loading });
  }

  const mount = async (routes: Route[], before: () => void = () => {}, node: React.ReactNode = d(Harness)) => {
    installFetchStub(routes);
    before();
    await act(async () => root.render(node));
    await flush();
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists mPOP then each account by its label', async () => {
    await mount([accountsRoute([MAIN_US, brokerAccount({ id: 4, nickname: 'Second', accountLast4: '0042' })])]);
    expect(brokerOptions()).toEqual(['Choose a broker', 'mPOP (screenshots)', MAIN_US_LABEL, 'Second · Meritz · ****0042']);
    expect(container.querySelector('label span')?.textContent).toBe('Broker');
    expect(byId('brokerField')!.className).toContain('col-span-2');
  });

  it('with accounts nothing is chosen, and the placeholder cannot be chosen back', async () => {
    await mount([accountsRoute([MAIN_US])]);
    expect(seen.choice).toEqual({ kind: 'unset' });
    expect(brokerSelect().value).toBe('');
    expect(brokerSelect().options[0]!.disabled).toBe(true);
    expect(brokerSelect().required).toBe(true);
  });

  it('with no account it lists only mPOP, already chosen', async () => {
    await mount([accountsRoute([])]);
    expect(brokerOptions()).toEqual(['mPOP (screenshots)']);
    expect(seen.choice).toEqual({ kind: 'mpop' });
    expect(brokerSelect().value).toBe('mpop');
    expect(brokerNote()).toBeNull();
  });

  it('choosing an account shows the Manual note, wired as the description; mPOP shows none', async () => {
    await mount([accountsRoute([MAIN_US])]);
    expect(brokerNote()).toBeNull();
    await chooseBroker(MAIN_US.id);
    expect(seen.choice).toEqual({ kind: 'account', id: 3 });
    expect(brokerNote()).toBe(lookup('en', 'broker.field.manualNote'));
    expect(document.getElementById(brokerSelect().getAttribute('aria-describedby') ?? '')?.textContent).toBe(lookup('en', 'broker.field.manualNote'));
    await chooseBroker('mpop');
    expect(seen.choice).toEqual({ kind: 'mpop' });
    expect(brokerNote()).toBeNull();
    expect(brokerSelect().hasAttribute('aria-describedby')).toBe(false);
  });

  it('is off until the list is read, with nothing chosen', async () => {
    let held = { release: () => {} };
    await mount([accountsRoute([MAIN_US])], () => {
      held = holdNext('GET', '/api/broker/accounts');
    });
    expect(seen.loading).toBe(true);
    expect(seen.choice).toEqual({ kind: 'unset' });
    expect(brokerSelect().disabled).toBe(true);
    held.release();
    await flush();
    expect(seen.loading).toBe(false);
    expect(brokerSelect().disabled).toBe(false);
    expect(brokerOptions()).toContain(MAIN_US_LABEL);
  });

  it('a list that cannot be read chooses nothing: mPOP is there to choose', async () => {
    await mount([accountsRoute([MAIN_US])], () => goOffline('GET', '/api/broker/accounts'));
    expect(seen.loading).toBe(false);
    expect(seen.choice).toEqual({ kind: 'unset' });
    expect(brokerOptions()).toEqual(['Choose a broker', 'mPOP (screenshots)']);
    await chooseBroker('mpop');
    expect(seen.choice).toEqual({ kind: 'mpop' });
  });

  it('forget drops the choice and reads the list again', async () => {
    const route = accountsRoute([MAIN_US]);
    await mount([route]);
    await chooseBroker(MAIN_US.id);
    route.json = accountsRoute([]).json;
    await act(async () => seen.forget());
    await flush();
    expect(seen.choice).toEqual({ kind: 'unset' });
    expect(brokerOptions()).toEqual(['Choose a broker', 'mPOP (screenshots)']);
  });

  it('reads in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    try {
      await mount([accountsRoute([MAIN_US])], () => {}, d(LangProvider, null, d(Harness)));
      expect(brokerOptions()).toEqual(['증권사를 선택하세요', 'mPOP (스크린샷)', 'Main US · 메리츠증권 · ****7801']);
      expect(container.querySelector('label span')?.textContent).toBe('증권사');
      await chooseBroker(MAIN_US.id);
      expect(brokerNote()).toBe(lookup('ko', 'broker.field.manualNote'));
    } finally {
      localStorage.removeItem('st-lang');
    }
  });
});
