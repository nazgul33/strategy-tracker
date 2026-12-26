// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { accountsRoute, brokerAccount } from '../../testing/brokerAccounts';
import { DELAYED_CHECK, MAIN_US, brokerNote, brokerOptions, brokerSelect, chooseBroker } from '../../testing/brokerField';
import { alertTextOrNull, buttonByText, byId, inputByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch, type FetchCalls } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { SETTINGS_ROUTE } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrCreateRunForm } = await import('./CreateRunForm');
const { resetDefaultCostMemo } = await import('../../defaultcost');
const { lookup } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

function inputByLabel(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll('label')].find((l) => (l.querySelector('span')?.textContent ?? '').includes(label));
  const el = found?.querySelector('input');
  if (!el) throw new Error(`input for label [${label}] not found`);
  return el;
}

describe('MrCreateRunForm: the Broker field', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  const post = { method: 'POST' as const, url: '/api/mr/runs', status: 201, json: { id: 7 } as unknown };
  const accounts = accountsRoute([MAIN_US]);

  const mount = async () => {
    await act(async () => root.render(d(MrCreateRunForm, { onCreated: () => {}, onCancel: () => {} })));
    await flush();
  };
  const fillValid = () =>
    act(async () => {
      setInputValue(inputByLabel('Ticker'), 'TQQQ');
      setInputValue(inputByLabel('Pool'), '50000');
    });
  const type = (testid: string, value: string) => act(async () => setInputValue(inputByTestId(testid), value));
  const submit = async () => {
    await act(async () => buttonByText('Create').click());
    await flush();
  };
  const body = () => stub[0]!.body as Record<string, unknown>;
  const warning = () => byId('brokerDelayedWarning')?.textContent ?? '';

  beforeEach(() => {
    resetDefaultCostMemo();
    post.status = 201;
    post.json = { id: 7 };
    accounts.json = accountsRoute([MAIN_US]).json;
    stub = installFetchStub([SETTINGS_ROUTE, accounts, post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the field is the first of the form, and the focus still starts on the name', async () => {
    await mount();
    expect(brokerSelect().compareDocumentPosition(inputByLabel('Name')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(brokerSelect().compareDocumentPosition(inputByLabel('Ticker')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(inputByLabel('Name'));
  });

  it('with an account, submitting without a choice shows broker.field.required and posts nothing', async () => {
    await mount();
    await fillValid();
    await submit();
    expect(stub).toHaveLength(0);
    expect(alertTextOrNull()).toBe('Choose a broker.');
    expect(alertTextOrNull()).toBe(lookup('en', 'broker.field.required'));
  });

  it('choosing the account posts brokerAccountId', async () => {
    await mount();
    await fillValid();
    await chooseBroker(MAIN_US.id);
    expect(brokerNote()).toBe(lookup('en', 'broker.field.manualNote'));
    await submit();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.url).toBe('/api/mr/runs');
    expect(body().brokerAccountId).toBe(MAIN_US.id);
    expect(body().ticker).toBe('TQQQ');
  });

  it('choosing mPOP posts no brokerAccountId key', async () => {
    await mount();
    await fillValid();
    await chooseBroker('mpop');
    expect(brokerNote()).toBeNull();
    await submit();
    expect(stub).toHaveLength(1);
    expect('brokerAccountId' in body()).toBe(false);
  });

  it('a delayed account with a cut-loss shows the warning and still posts', async () => {
    accounts.json = accountsRoute([brokerAccount({ ...MAIN_US, lastCheck: DELAYED_CHECK })]).json;
    await mount();
    await fillValid();
    await chooseBroker(MAIN_US.id);
    expect(warning()).toBe('');
    await type('cutLossInput', '3.5');
    expect(warning()).toBe(lookup('en', 'broker.field.delayedWarning'));
    expect(byId('brokerDelayedWarning')!.compareDocumentPosition(inputByTestId('cutLossInput')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    await submit();
    expect(stub).toHaveLength(1);
    expect(body()).toMatchObject({ brokerAccountId: MAIN_US.id, cutLossPpm: 35_000 });
  });

  it('the warning goes with the cut-loss, with mPOP, and is not shown for real-time prices', async () => {
    accounts.json = accountsRoute([
      brokerAccount({ ...MAIN_US, lastCheck: DELAYED_CHECK }),
      brokerAccount({ id: 4, nickname: 'Live', lastCheck: { ...DELAYED_CHECK, prices: 'realtime' } }),
    ]).json;
    await mount();
    await chooseBroker(MAIN_US.id);
    await type('cutLossInput', '3.5');
    expect(warning()).not.toBe('');
    await type('cutLossInput', '0');
    expect(warning()).toBe('');
    await type('cutLossInput', '3.5');
    await chooseBroker('mpop');
    expect(warning()).toBe('');
    await chooseBroker(4);
    expect(warning()).toBe('');
  });

  it('a 422 broker-ticker-unknown is worded and keeps the form open', async () => {
    post.status = 422;
    post.json = { error: 'broker-ticker-unknown' };
    await mount();
    await fillValid();
    await chooseBroker(MAIN_US.id);
    await submit();
    expect(alertTextOrNull()).toBe('The broker does not know this ticker.');
    expect(buttonByText('Create')).toBeTruthy();
    expect(inputByLabel('Ticker').value).toBe('TQQQ');
    expect(brokerSelect().value).toBe(String(MAIN_US.id));
  });

  it.each([
    [404, 'broker-account-unknown', 'That broker account no longer exists. Choose another.'],
    [502, 'broker-unreachable', 'The broker could not be reached to look up the ticker. Try again.'],
    [503, 'broker-off', 'Broker accounts are off on this server (no BROKER_SECRET_KEY).'],
  ])('a %d %s is worded', async (status, code, text) => {
    post.status = status;
    post.json = { error: code };
    await mount();
    await fillValid();
    await chooseBroker(MAIN_US.id);
    await submit();
    expect(alertTextOrNull()).toBe(text);
    expect(alertTextOrNull()).toBe(lookup('en', `fillErr.${code}`));
  });

  it('after a 404 broker-account-unknown the choice is asked again, from the list read again', async () => {
    post.status = 404;
    post.json = { error: 'broker-account-unknown' };
    await mount();
    await fillValid();
    await chooseBroker(MAIN_US.id);
    accounts.json = accountsRoute([]).json;
    await submit();
    expect(brokerSelect().value).toBe('');
    expect(brokerOptions()).toEqual(['Choose a broker', 'mPOP (screenshots)']);
    stub.reset();
    await submit();
    expect(stub).toHaveLength(0);
    expect(alertTextOrNull()).toBe('Choose a broker.');
  });
});
