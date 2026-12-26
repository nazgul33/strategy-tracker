// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../../testing/fetchStub';
import type { FetchCalls, Route } from '../../../testing/fetchStub';
import { DRAFT, FIELD_IDS, PARAMS, simConfigKit } from '../../../testing/mrSimConfig';
import type { SimRunDto } from '../../../api';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrSimConfigPanel } = await import('./SimConfigPanel');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const { input, button, type, flush, click } = simConfigKit(act);

describe('MrSimConfigPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let applied = 0;
  let routes: Route[];

  const render = async (run: SimRunDto = DRAFT) => {
    await act(async () => {
      root.render(d(MrSimConfigPanel, { run, params: PARAMS, onApplied: () => (applied += 1) }));
    });
  };

  beforeEach(() => {
    applied = 0;
    window.location.hash = '#/mr/sim/3';
    routes = [
      { method: 'PUT', url: '/api/mr/sim/3', json: { id: 3, dayCount: 5 } },
      { method: 'POST', url: '/api/mr/sim/3/save', status: 204, json: undefined },
      { method: 'DELETE', url: '/api/mr/sim/3', status: 204, json: undefined },
    ];
    calls = installFetchStub(routes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('prefills every field from the run DTO and paramsJson', async () => {
    await render();
    expect(input('simFromInput').value).toBe('2026-01-02');
    expect(input('simToInput').value).toBe('2026-06-30');
    expect(input('simPoolInput').value).toBe('100000');
    expect(input('costInput').value).toBe('0.070');
    expect(input('buyGapInput').value).toBe('0.5');
    expect(input('sellGapInput').value).toBe('2');
    expect(input('cutLossInput').value).toBe('3.5');
    expect(input('bucketCountInput').value).toBe('8');
    expect(input('maxAgeInput').value).toBe('30');
    expect(document.querySelector('[data-testid="simStatusBadge"]')!.textContent).toBe('Draft');
    expect(button('simApplyBtn')).not.toBeNull();
    expect(button('simSaveBtn')).not.toBeNull();
    expect(button('simDiscardBtn')).not.toBeNull();
  });

  it('shows blank for unset gaps and cut-loss', async () => {
    await render({ ...DRAFT, buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0 });
    expect(input('buyGapInput').value).toBe('');
    expect(input('sellGapInput').value).toBe('');
    expect(input('cutLossInput').value).toBe('');
  });

  it('the ticker is displayed but has no input', async () => {
    await render();
    expect(document.querySelector('[data-testid="simConfigTicker"]')!.textContent).toBe('QQQ');
    const values = Array.from(document.querySelectorAll('input')).map((i) => i.value);
    expect(values).not.toContain('QQQ');
    expect(document.querySelectorAll('input').length).toBe(FIELD_IDS.length);
  });

  it('Apply calls updateSimRun with the edited config and refetches', async () => {
    await render();
    await type('cutLossInput', '5');
    await type('buyGapInput', '');
    await type('bucketCountInput', '6');
    await click('simApplyBtn');

    expect(calls.length).toBe(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/mr/sim/3');
    expect(calls[0]!.body).toMatchObject({
      from: '2026-01-02',
      to: '2026-06-30',
      poolCents: 10_000_000,
      costPpm: 700,
      buyGapPpm: 0,
      sellGapPpm: 20_000,
      cutLossPpm: 50_000,
      params: { bucketCount: 6, maxAgeDays: 30 },
    });
    expect('ticker' in (calls[0]!.body as object)).toBe(false);
    expect(applied).toBe(1);
    // Still an editable draft afterwards: Apply can run again.
    expect(button('simApplyBtn')!.disabled).toBe(false);
  });

  it('Apply surfaces a validation error without calling the API', async () => {
    await render();
    await type('simFromInput', '2026-07-01');
    await click('simApplyBtn');

    expect(calls.length).toBe(0);
    expect(applied).toBe(0);
    expect(document.body.textContent).toContain('Start must be before end.');

    await type('simFromInput', '2026-01-02');
    await type('simPoolInput', '0');
    await click('simApplyBtn');
    expect(calls.length).toBe(0);
    expect(document.body.textContent).toContain('Enter a pool amount greater than zero.');
  });

  it('marks a malformed percent and disables Apply until it is fixed', async () => {
    await render();
    for (const bad of ['3.55', '60', 'abc']) {
      await type('cutLossInput', bad);
      expect(input('cutLossInput').getAttribute('aria-invalid')).toBe('true');
      expect(button('simApplyBtn')!.disabled).toBe(true);
    }
    await type('cutLossInput', '3.5');
    expect(input('cutLossInput').getAttribute('aria-invalid')).toBeNull();
    expect(button('simApplyBtn')!.disabled).toBe(false);
    await type('costInput', '0.0701');
    expect(input('costInput').getAttribute('aria-invalid')).toBe('true');
    expect(button('simApplyBtn')!.disabled).toBe(true);
  });
});
