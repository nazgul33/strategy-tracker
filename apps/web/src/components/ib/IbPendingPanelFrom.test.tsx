// IbPendingPanel: the line that says from which day the run assumes.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { IB_CYCLE, IB_RUN } from '../../testing/ib';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DAY_FILLED, ibAssumedDetail } from '../../testing/ibAssumed';
import { ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');
const { LangProvider } = await import('../../i18n');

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

describe('IbPendingPanel: from which day a run assumes', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (assumeFrom: string | null, startDate = '2026-12-07') => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { run: { ...IB_RUN, assumeFrom }, cycle: { ...IB_CYCLE, startDate } });
    await act(async () => root.render(d(LangProvider, null, d(IbPendingPanel, { runId: 5, detail, onChanged: () => {} }))));
    await h.flush();
  };
  const line = () => container.querySelector('[data-testid="ibAssumedFrom"]')?.textContent ?? null;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    resetIbTab();
    setIbTab([IB_DAY_FILLED]);
    installFetchStub(ibTabRoutes);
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

  it('says it when the run assumes from a day after its cycle started', async () => {
    await mount('2026-12-09', '2026-12-01');
    expect(line()).toBe('Unbooked days are assumed from 2026-12-09 on. Earlier days of this cycle are booked by hand.');
  });

  it('says nothing when the run assumes from the start of the cycle, from before it, or not at all', async () => {
    await mount('2026-12-07');
    expect(line()).toBeNull();
    await mount('2026-12-01', '2026-12-07');
    expect(line()).toBeNull();
    await mount(null);
    expect(line()).toBeNull();
  });

  it('words the line in Korean with the date and nothing left over', async () => {
    localStorage.setItem('st-lang', 'ko');
    await mount('2026-12-09', '2026-12-01');
    expect(line()).toBe(lookup('ko', 'ib.assumed.from', { date: '2026-12-09' }));
    expect(line()).toContain('2026-12-09');
    expect(line()).not.toMatch(/[{}]|ib\./);
  });
});
