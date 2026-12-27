// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { accountsRoute } from '../../testing/brokerAccounts';
import { alertTextOrNull, inputByTestId, setInputValue } from '../../testing/dom';
import { flush } from '../../testing/flush';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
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

const VALID = { ibNameInput: 'TQQQ infinite', ibTickerInput: 'tqqq', ibPoolInput: '10000' };
const DEFAULT_BODY = {
  name: 'TQQQ infinite',
  ticker: 'TQQQ',
  poolCents: 1_000_000,
  splits: 40,
  volatilityPpm: 150_000,
  takeProfitPpm: 150_000,
  takeProfitType: 'normal',
  acceptancePpm: 300_000,
  firstBigPpm: 100_000,
  midBigPpm: 150_000,
  ladderCoverPpm: 300_000,
  ladderMaxRows: 30,
  compounding: false,
  costPpm: 700,
};

describe('IbCreateForm', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;
  let created: number[];
  let ran: number[];
  const post = { method: 'POST' as const, url: '/api/ib/runs', status: 201, json: { id: 7 } as unknown };

  const type = (testid: string, value: string) => act(async () => setInputValue(inputByTestId(testid), value));
  const choose = (testid: string, value: string) =>
    act(async () => {
      const select = document.querySelector(`[data-testid="${testid}"]`) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const fillValid = async (over: Record<string, string> = {}) => {
    const values: Record<string, string> = { ...VALID, ...over };
    for (const [id, value] of Object.entries(values)) await type(id, value);
  };
  const submit = async () => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Create');
    if (!btn) throw new Error('Create button not found');
    await act(async () => btn.click());
    await flush();
  };
  const body = () => stub[0]!.body as Record<string, unknown>;
  const value = (testid: string) => inputByTestId(testid).value;

  beforeEach(async () => {
    resetDefaultCostMemo();
    post.status = 201;
    post.json = { id: 7 };
    created = [];
    ran = [];
    stub = installFetchStub([SETTINGS_ROUTE, accountsRoute([]), post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        d(IbCreateForm, {
          onCreated: (id: number) => created.push(id),
          onRunCreated: (id: number) => ran.push(id),
          onCancel: () => {},
        }),
      ),
    );
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('starts with the focus on the first field', () => {
    expect(document.activeElement).toBe(inputByTestId('ibNameInput'));
  });

  it('posts the defaults for a ticker other than SOXL', async () => {
    expect(inputByTestId('ibReverseOnPrice').checked).toBe(false);
    await fillValid();
    await submit();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.url).toBe('/api/ib/runs');
    expect(body()).toEqual(DEFAULT_BODY);
  });

  it('posts the reverse threshold in tenths when typed, and nothing for an empty field', async () => {
    await fillValid({ ibReverseAboveInput: '37.4' });
    await submit();
    expect(body()).toEqual({ ...DEFAULT_BODY, reverseAboveTenths: 374 });
  });

  it('shows the placeholder splits − 1, and refuses a threshold outside the splits chosen before any request', async () => {
    expect(inputByTestId('ibReverseAboveInput').value).toBe('');
    expect(inputByTestId('ibReverseAboveInput').placeholder).toBe('39.0');
    await fillValid({ ibReverseAboveInput: '40' });
    await submit();
    expect(stub).toHaveLength(0);
    expect(alertTextOrNull()).toBe(lookup('en', 'ib.invalidReverseAbove'));
  });

  it('the box is sent as reverseOnPrice: true when ticked', async () => {
    await fillValid();
    await act(async () => inputByTestId('ibReverseOnPrice').click());
    expect(inputByTestId('ibReverseOnPrice').checked).toBe(true);
    await submit();
    expect(body()).toMatchObject({ ticker: 'TQQQ', reverseOnPrice: true });
  });

  it('posts 20 % for both percentages when the ticker is SOXL', async () => {
    await fillValid({ ibTickerInput: 'soxl' });
    await submit();
    expect(body()).toMatchObject({ ticker: 'SOXL', volatilityPpm: 200_000, takeProfitPpm: 200_000 });
  });

  it('prefills the defaults and the server default cost', () => {
    const ids = [
      'ibVolatilityInput',
      'ibTakeProfitInput',
      'ibAcceptanceInput',
      'ibFirstBigInput',
      'ibMidBigInput',
      'ibLadderCoverInput',
      'ibLadderRowsInput',
      'ibCostInput',
    ];
    expect(ids.map(value)).toEqual(['15', '15', '30', '10', '15', '30', '30', '0.070']);
    expect((document.querySelector('[data-testid="ibSplitsSelect"]') as HTMLSelectElement).value).toBe('40');
    expect((document.querySelector('[data-testid="ibTakeProfitTypeSelect"]') as HTMLSelectElement).value).toBe('normal');
    expect(inputByTestId('ibCompoundingInput').checked).toBe(false);
  });

  it('both percentages follow the ticker until edited: an edited one no longer does, the other one still does', async () => {
    const percents = () => [value('ibVolatilityInput'), value('ibTakeProfitInput')];
    await type('ibTickerInput', 'soxl');
    expect(percents()).toEqual(['20', '20']);
    await type('ibTickerInput', 'tqqq');
    expect(percents()).toEqual(['15', '15']);
    await type('ibVolatilityInput', '18');
    await type('ibTickerInput', 'SOXL');
    expect(percents()).toEqual(['18', '20']);
    await type('ibTakeProfitInput', '12.5');
    await type('ibTickerInput', 'TQQQ');
    expect(percents()).toEqual(['18', '12.5']);
    await fillValid({ ibTickerInput: 'soxl' });
    await submit();
    expect(body()).toMatchObject({ volatilityPpm: 180_000, takeProfitPpm: 125_000 });
  });

  it('sends the chosen splits, order type, big numbers, ladder and compounding', async () => {
    await fillValid({
      ibAcceptanceInput: '25',
      ibFirstBigInput: '5.5',
      ibMidBigInput: '25',
      ibLadderCoverInput: '40',
      ibLadderRowsInput: '12',
      ibCostInput: '0.25',
    });
    await choose('ibSplitsSelect', '20');
    await choose('ibTakeProfitTypeSelect', 'loc');
    await act(async () => inputByTestId('ibCompoundingInput').click());
    await submit();
    expect(body()).toMatchObject({
      splits: 20,
      takeProfitType: 'loc',
      acceptancePpm: 250_000,
      firstBigPpm: 55_000,
      midBigPpm: 250_000,
      ladderCoverPpm: 400_000,
      ladderMaxRows: 12,
      compounding: true,
      costPpm: 2500,
    });
  });

  it('uses the ticker as the name when the name is blank', async () => {
    await fillValid({ ibNameInput: '  ' });
    await submit();
    expect(body().name).toBe('TQQQ');
  });

  // The form's own checks, and one of the settings parser (its other rows are in ibText.test.ts).
  const CHECKS: [label: string, field: string, value: string, key: string][] = [
    ['ticker with a digit', 'ibTickerInput', 'TQ1', 'runInvalidTicker'],
    ['ticker over 10 characters', 'ibTickerInput', 'ABCDEFGHIJK', 'runInvalidTicker'],
    ['name over 128 characters', 'ibNameInput', 'x'.repeat(129), 'ib.invalidName'],
    ['zero pool', 'ibPoolInput', '0', 'ib.invalidPool'],
    ['bad cost', 'ibCostInput', 'x', 'runInvalidCostPpm'],
  ];

  it.each(CHECKS)('blocks the request: %s', async (_label, field, text, key) => {
    await fillValid({ [field]: text });
    await submit();
    expect(stub).toHaveLength(0);
    expect(alertTextOrNull()).toBe(lookup('en', key));
  });

  it('words ib-name-taken and keeps the form open', async () => {
    post.status = 409;
    post.json = { error: 'ib-name-taken' };
    await fillValid();
    await submit();
    expect(alertTextOrNull()).toBe('Another run already uses this name. Choose a different name.');
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Create')).toBe(true);
    expect(created).toEqual([]);
    expect(ran).toEqual([]);
    expect(value('ibNameInput')).toBe(VALID.ibNameInput);
  });

  it('shows a status note with a link to the new run', async () => {
    await fillValid();
    await submit();
    expect(document.querySelector('[role="status"]')?.textContent).toContain('IB run #7 created');
    expect(ran).toEqual([7]);
    const link = document.querySelector('a[href="#/ib/7"]') as HTMLAnchorElement;
    expect(created).toEqual([]);
    await act(async () => link.click());
    expect(created).toEqual([7]);
  });
});
