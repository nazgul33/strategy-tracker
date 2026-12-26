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

  it('shows a sim-finalized refusal from Apply and refetches so the page catches up', async () => {
    routes[0]!.status = 409;
    routes[0]!.json = { error: 'sim-finalized' };
    await render();
    await click('simApplyBtn');
    expect(document.body.textContent).toContain('already saved');
    expect(applied).toBe(1);
  });

  it('shows other Apply failures with their code and does not refetch', async () => {
    routes[0]!.status = 502;
    routes[0]!.json = { error: 'market-data:upstream' };
    await render();
    await click('simApplyBtn');
    expect(document.body.textContent).toContain('market-data:upstream');
    expect(applied).toBe(0);
  });

  it('offers Save only for the config that was applied', async () => {
    await render();
    expect(button('simSaveBtn')!.disabled).toBe(false);
    await type('cutLossInput', '5');
    expect(button('simSaveBtn')!.disabled).toBe(true);
    expect(document.body.textContent).toContain('Unapplied changes');
    await click('simApplyBtn');
    expect(button('simSaveBtn')!.disabled).toBe(false);
    expect(document.body.textContent).not.toContain('Unapplied changes');
    // Editing back to something else makes it dirty again.
    await type('cutLossInput', '6');
    expect(button('simSaveBtn')!.disabled).toBe(true);
  });

  it('Save calls saveSimRun, then the panel is read-only with no Apply/Save/Discard', async () => {
    await render();
    await click('simSaveBtn');

    expect(calls.length).toBe(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('/api/mr/sim/3/save');
    expect(applied).toBe(1);
    expect(button('simApplyBtn')).toBeNull();
    expect(button('simSaveBtn')).toBeNull();
    expect(button('simDiscardBtn')).toBeNull();
    for (const id of FIELD_IDS) expect(input(id).disabled).toBe(true);
    expect(document.querySelector('[data-testid="simStatusBadge"]')!.textContent).toBe('Saved');
  });

  it('a failed Save keeps the draft editable and shows the error', async () => {
    routes[1]!.status = 409;
    routes[1]!.json = { error: 'sim-finalized' };
    await render();
    await click('simSaveBtn');
    expect(document.body.textContent).toContain('already saved');
    expect(applied).toBe(1);
  });

  it('Discard confirms, calls deleteSimRun, and navigates to #/mr/sim', async () => {
    await render();
    await click('simDiscardBtn');
    expect(calls.length).toBe(0);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    await click('simDiscardConfirmBtn');
    expect(calls.length).toBe(1);
    expect(calls[0]!.method).toBe('DELETE');
    expect(calls[0]!.url).toBe('/api/mr/sim/3');
    expect(window.location.hash).toBe('#/mr/sim');
  });

  it('cancelling the Discard dialog deletes nothing', async () => {
    await render();
    await click('simDiscardBtn');
    await click('simDiscardCancelBtn');
    expect(calls.length).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(window.location.hash).toBe('#/mr/sim/3');
  });

  it('a finalized run renders read-only from the start', async () => {
    await render({ ...DRAFT, draft: false });
    expect(button('simApplyBtn')).toBeNull();
    expect(button('simSaveBtn')).toBeNull();
    expect(button('simDiscardBtn')).toBeNull();
    for (const id of FIELD_IDS) expect(input(id).disabled).toBe(true);
    expect(input('cutLossInput').value).toBe('3.5');
    expect(document.querySelector('[data-testid="simStatusBadge"]')!.textContent).toBe('Saved');
    expect(calls.length).toBe(0);
  });
});

