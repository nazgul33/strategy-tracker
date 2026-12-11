// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCorrectionsPanel } = await import('./IbCorrectionsPanel');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('IbCorrectionsPanel of a closed run', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (closed?: boolean, cashAdjustable = false) => {
    await act(async () =>
      root.render(d(IbCorrectionsPanel, { runId: 5, costPpm: 700, today: '2026-12-09', cashAdjustable, cycleStart: '2026-12-01', onChanged: async () => {}, closed })),
    );
    await h.flush();
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    installFetchStub([{ url: '/corrections', json: [] }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a closed run: no cash button (cashAdjustable false) and no split entry', async () => {
    await mount(true);
    expect(q('ibCorrectionsPanel')).not.toBeNull();
    expect(q('ibCorrCash')).toBeNull();
    expect(q('ibCorrSplit')).toBeNull();
  });

  it('a run that is not closed keeps the split entry, and the cash button follows cashAdjustable', async () => {
    await mount(undefined, true);
    expect(q('ibCorrSplit')).not.toBeNull();
    expect(q('ibCorrCash')).not.toBeNull();
    await mount(false, false);
    expect(q('ibCorrSplit')).not.toBeNull();
    expect(q('ibCorrCash')).toBeNull();
  });
});
