// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { elementByTestId, inputByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { goOffline } from '../../testing/offline';
import { IB_RUN, IB_SETTINGS } from '../../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSettingsModal } = await import('./IbSettingsModal');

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

const post = { method: 'POST' as const, url: '/api/ib/runs/5/settings', status: 200, json: { ok: true } as unknown };

describe('IbSettingsModal', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;
  let mounts = 0;

  const buttonByText = (text: string) => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === text);
    if (!btn) throw new Error(`button [${text}] not found`);
    return btn;
  };
  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const choose = (id: string, value: string) =>
    act(async () => {
      const select = elementByTestId(id) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const save = async () => {
    await act(async () => buttonByText('Save').click());
    await flush();
  };
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;
  const mount = async (run: IbRunDto) => {
    await act(async () => root.render(d(IbSettingsModal, { key: (mounts += 1), run, onClose: () => (closed += 1), onSaved: () => (saved += 1) })));
    await flush();
  };

  beforeEach(async () => {
    post.status = 200;
    post.json = { ok: true };
    closed = 0;
    saved = 0;
    calls = installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount(IB_RUN);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('prefills every setting of the run, but not the name or the ticker', () => {
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Run settings');
    expect(inputByTestId('ibPoolInput').value).toBe('10000.00');
    expect((elementByTestId('ibSplitsSelect') as HTMLSelectElement).value).toBe('20');
    expect(inputByTestId('ibVolatilityInput').value).toBe('20');
    expect(inputByTestId('ibTakeProfitInput').value).toBe('20');
    expect((elementByTestId('ibTakeProfitTypeSelect') as HTMLSelectElement).value).toBe('normal');
    expect(inputByTestId('ibAcceptanceInput').value).toBe('30');
    expect(inputByTestId('ibFirstBigInput').value).toBe('10');
    expect(inputByTestId('ibMidBigInput').value).toBe('15');
    expect(inputByTestId('ibLadderCoverInput').value).toBe('30');
    expect(inputByTestId('ibLadderRowsInput').value).toBe('30');
    expect(inputByTestId('ibCompoundingInput').checked).toBe(false);
    expect(inputByTestId('ibCostInput').value).toBe('0.070');
    expect(document.querySelector('[data-testid="ibNameInput"]')).toBeNull();
    expect(document.querySelector('[data-testid="ibTickerInput"]')).toBeNull();
    expect(document.activeElement).toBe(inputByTestId('ibPoolInput'));
  });

  it('prefills a percent with four decimals exactly, so saving it again changes nothing', async () => {
    await mount({ ...IB_RUN, settings: { ...IB_SETTINGS, volatilityPpm: 123_456, midBigPpm: 100 } });
    expect(inputByTestId('ibVolatilityInput').value).toBe('12.3456');
    expect(inputByTestId('ibMidBigInput').value).toBe('0.01');
    await save();
    expect(calls).toHaveLength(0);
    await type('ibLadderRowsInput', '25');
    await save();
    expect(calls[0]!.body).toEqual({ ladderMaxRows: 25 });
  });

  it('says what applies when', () => {
    expect(elementByTestId('ibSettingsNote').textContent).toBe(
      'Splits, the accepted volatility range and the pool apply from the next cycle. ' +
        'The fee rate changes the current cycle and later ones, never an earlier cycle: fills already booked keep their fees, ' +
        'and the fees of fills still assumed (days not settled yet) are worked out again at the new rate. ' +
        'The other settings apply from the next orders.',
    );
  });

  it('posts nothing when no field changed, and says so', async () => {
    await save();
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe(lookup('en', 'settingsUnchanged'));
    expect(saved).toBe(0);
  });

  it('posts only the field changed: the volatility, not the pool, the other settings or the cost rate', async () => {
    await type('ibVolatilityInput', '25');
    await save();
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/ib/runs/5/settings/check', body: { volatilityPpm: 250_000 } },
      { method: 'POST', url: '/api/ib/runs/5/settings', body: { volatilityPpm: 250_000 } },
    ]);
  });

  it('posts the fee rate alone when only it changed', async () => {
    await type('ibCostInput', '0.1');
    await save();
    expect(calls[1]).toEqual({ method: 'POST', url: '/api/ib/runs/5/settings', body: { costPpm: 1000 } });
  });

  it('sends every setting in ppm and cents', async () => {
    await type('ibPoolInput', '12,000.50');
    await choose('ibSplitsSelect', '30');
    await type('ibVolatilityInput', '18.5');
    await type('ibTakeProfitInput', '12.5');
    await choose('ibTakeProfitTypeSelect', 'loc');
    await type('ibAcceptanceInput', '25');
    await type('ibFirstBigInput', '8');
    await type('ibMidBigInput', '12.25');
    await type('ibLadderCoverInput', '35');
    await type('ibLadderRowsInput', '20');
    await act(async () => inputByTestId('ibCompoundingInput').click());
    await type('ibCostInput', '0.1');
    await save();
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe('/api/ib/runs/5/settings/check');
    expect(calls[1]).toEqual({
      method: 'POST',
      url: '/api/ib/runs/5/settings',
      body: {
        splits: 30,
        poolCents: 1_200_050,
        volatilityPpm: 185_000,
        takeProfitPpm: 125_000,
        takeProfitType: 'loc',
        acceptancePpm: 250_000,
        firstBigPpm: 80_000,
        midBigPpm: 122_500,
        ladderCoverPpm: 350_000,
        ladderMaxRows: 20,
        compounding: true,
        costPpm: 1000,
      },
    });
  });

  const CHECKS: [string, string, string, string][] = [
    ['a pool of 0', 'ibPoolInput', '0', 'ib.invalidPool'],
    ['a pool below one cent per split', 'ibPoolInput', '0.10', 'ib.invalidPool'],
    ['a pool that is not a number', 'ibPoolInput', 'abc', 'ib.invalidPool'],
    ['a volatility range of 0', 'ibVolatilityInput', '0', 'ib.invalidVolatility'],
    ['a volatility range of 100', 'ibVolatilityInput', '100', 'ib.invalidVolatility'],
    ['a take-profit of 0', 'ibTakeProfitInput', '0', 'ib.invalidTakeProfit'],
    ['a take-profit above 500', 'ibTakeProfitInput', '501', 'ib.invalidTakeProfit'],
    ['an acceptance range of 100', 'ibAcceptanceInput', '100', 'ib.invalidAcceptance'],
    ['a first-buy big number that is not a number', 'ibFirstBigInput', 'x', 'ib.invalidFirstBig'],
    ['a mid-cycle big number with a sign', 'ibMidBigInput', '-1', 'ib.invalidMidBig'],
    ['a first-buy big number above the acceptance range', 'ibFirstBigInput', '31', 'ib.invalidBigAboveAcceptance'],
    ['a ladder cover of 0', 'ibLadderCoverInput', '0', 'ib.invalidLadderCover'],
    ['31 ladder rows', 'ibLadderRowsInput', '31', 'ib.invalidLadderRows'],
    ['blank ladder rows', 'ibLadderRowsInput', '', 'ib.invalidLadderRows'],
    ['a cost that is not a number', 'ibCostInput', 'abc', 'runInvalidCostPpm'],
    ['a cost with four decimals', 'ibCostInput', '0.0705', 'runInvalidCostPpm'],
  ];
  for (const [name, id, value, key] of CHECKS) {
    it(`blocks the request for ${name}`, async () => {
      await type(id, value);
      await save();
      expect(calls).toHaveLength(0);
      expect(alertText()).toBe(lookup('en', key));
      expect(saved).toBe(0);
    });
  }

  it('words a server error and keeps the form open', async () => {
    post.status = 422;
    post.json = { error: 'ib-too-large' };
    await type('ibLadderRowsInput', '25');
    await save();
    expect(alertText()).toBe(lookup('en', 'ibErr.ib-too-large'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(saved).toBe(0);
  });

  it('words a 409 ib-run-no-funds and keeps the form open', async () => {
    post.status = 409;
    post.json = { error: 'ib-run-no-funds' };
    await type('ibLadderRowsInput', '25');
    await save();
    expect(alertText()).toBe(lookup('en', 'ibErr.ib-run-no-funds'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(saved).toBe(0);
  });

  it('words a network failure and keeps the form open', async () => {
    goOffline('POST', '/settings');
    await type('ibLadderRowsInput', '25');
    await save();
    expect(alertText()).toBe(lookup('en', 'errNetwork'));
    expect(saved).toBe(0);
  });

  it('shows the saved view with Close after a successful save', async () => {
    await type('ibLadderRowsInput', '25');
    await save();
    expect(document.querySelector('[role="status"]')!.textContent).toBe(
      'Settings saved. Splits, the accepted volatility range and the pool apply from the next cycle; ' +
        'the fee rate applies to the current cycle and later ones, the fees of fills still assumed included; ' +
        'the rest applies from the next orders.',
    );
    expect(saved).toBe(1);
    expect(document.querySelector('[data-testid="ibPoolInput"]')).toBeNull();
    await act(async () => buttonByText('Close').click());
    expect(closed).toBe(1);
  });

  it('Cancel closes it without a request', async () => {
    await act(async () => buttonByText('Cancel').click());
    expect(closed).toBe(1);
    expect(calls).toHaveLength(0);
  });
});
