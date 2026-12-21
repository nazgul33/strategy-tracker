// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { accountsRoute } from '../../testing/brokerAccounts';
import { MAIN_US, brokerNote, brokerOptions, brokerSelect, chooseBroker } from '../../testing/brokerField';
import { alertTextOrNull, buttonByText, byId, inputByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch, type FetchCalls } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { SETTINGS_ROUTE } from '../../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCreateForm } = await import('./IbCreateForm');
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

describe('IbCreateForm: the Broker field', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let created: number[];
  const post = { method: 'POST' as const, url: '/api/ib/runs', status: 201, json: { id: 7 } as unknown };
  const accounts = accountsRoute([MAIN_US]);

  const fillValid = async () => {
    for (const [id, value] of [['ibNameInput', 'TQQQ infinite'], ['ibTickerInput', 'tqqq'], ['ibPoolInput', '10000']] as const) {
      await act(async () => setInputValue(inputByTestId(id), value));
    }
  };
  const submit = async () => {
    await act(async () => buttonByText('Create').click());
    await flush();
  };
  const body = () => stub[0]!.body as Record<string, unknown>;

  beforeEach(async () => {
    resetDefaultCostMemo();
    post.status = 201;
    post.json = { id: 7 };
    accounts.json = accountsRoute([MAIN_US]).json;
    created = [];
    stub = installFetchStub([SETTINGS_ROUTE, accounts, post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbCreateForm, { onCreated: (id: number) => created.push(id), onCancel: () => {} })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the field is the first of the form, and the focus still starts on the name', () => {
    expect(brokerSelect().compareDocumentPosition(inputByTestId('ibNameInput')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(brokerSelect().compareDocumentPosition(inputByTestId('ibTickerInput')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.activeElement).toBe(inputByTestId('ibNameInput'));
  });

  it('with an account, submitting without a choice shows broker.field.required and posts nothing', async () => {
    await fillValid();
    await submit();
    expect(stub).toHaveLength(0);
    expect(alertTextOrNull()).toBe('Choose a broker.');
  });

  it('the broker is asked for before any other field is checked', async () => {
    await submit();
    expect(alertTextOrNull()).toBe(lookup('en', 'broker.field.required'));
    await chooseBroker('mpop');
    await submit();
    expect(alertTextOrNull()).toBe(lookup('en', 'runInvalidTicker'));
    expect(stub).toHaveLength(0);
  });

  it('choosing the account posts brokerAccountId', async () => {
    await fillValid();
    await chooseBroker(MAIN_US.id);
    expect(brokerNote()).toBe(lookup('en', 'broker.field.manualNote'));
    await submit();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.url).toBe('/api/ib/runs');
    expect(body()).toMatchObject({ name: 'TQQQ infinite', ticker: 'TQQQ', poolCents: 1_000_000, brokerAccountId: MAIN_US.id });
  });

  it('choosing mPOP posts no brokerAccountId key', async () => {
    await fillValid();
    await chooseBroker('mpop');
    expect(brokerNote()).toBeNull();
    await submit();
    expect(stub).toHaveLength(1);
    expect('brokerAccountId' in body()).toBe(false);
  });

  it('shows no delayed-prices warning: IB has no cut-loss', async () => {
    await chooseBroker(MAIN_US.id);
    expect(byId('brokerDelayedWarning')).toBeNull();
  });

  it('a 404 broker-account-unknown is worded', async () => {
    post.status = 404;
    post.json = { error: 'broker-account-unknown' };
    await fillValid();
    await chooseBroker(MAIN_US.id);
    await submit();
    expect(alertTextOrNull()).toBe('That broker account no longer exists. Choose another.');
    expect(buttonByText('Create')).toBeTruthy();
    expect(created).toEqual([]);
    expect(inputByTestId('ibNameInput').value).toBe('TQQQ infinite');
  });

  it('after it the choice is asked again, from the list read again', async () => {
    post.status = 404;
    post.json = { error: 'broker-account-unknown' };
    await fillValid();
    await chooseBroker(MAIN_US.id);
    accounts.json = accountsRoute([]).json;
    await submit();
    expect(brokerSelect().value).toBe('');
    expect(brokerOptions()).toEqual(['Choose a broker', 'mPOP (screenshots)']);
  });

  it.each([
    [422, 'broker-ticker-unknown', 'The broker does not know this ticker.'],
    [502, 'broker-unreachable', 'The broker could not be reached to look up the ticker. Try again.'],
    [503, 'broker-off', 'Broker accounts are off on this server (no BROKER_SECRET_KEY).'],
  ])('a %d %s is worded and keeps the choice', async (status, code, text) => {
    post.status = status;
    post.json = { error: code };
    await fillValid();
    await chooseBroker(MAIN_US.id);
    await submit();
    expect(alertTextOrNull()).toBe(text);
    expect(alertTextOrNull()).toBe(lookup('en', `ibErr.${code}`));
    expect(brokerSelect().value).toBe(String(MAIN_US.id));
  });
});
