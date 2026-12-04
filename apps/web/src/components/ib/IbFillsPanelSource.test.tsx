// IbFillsPanel: the badge of a fill's source, and the days a typed fill would settle handed on to the add dialog.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbFillDto } from '../../api.ib.types';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
import { IB_CYCLES, IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillsPanel } = await import('./IbFillsPanel');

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

const fill = (id: number, source: IbFillDto['source']): IbFillDto => ({ ...IB_FILLS[0]!, id, source, cycleSeq: 2 });

describe('IbFillsPanel source and settle warning', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let fills: IbFillDto[];

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () => root.render(d(IbFillsPanel, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onChanged: () => {}, ...props })));
    await h.flush();
  };
  const badge = (id: number) => document.querySelector(`[data-testid="ibFillSource-${id}"]`);

  beforeEach(() => {
    fills = [fill(31, 'assumed'), fill(32, 'capture'), fill(33, 'manual')];
    installFetchStub([
      { url: '/cycles', json: IB_CYCLES },
      {
        url: '/fills',
        get json() {
          return fills;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('marks an assumed fill and a screenshot fill next to the fill, and a typed fill not at all', async () => {
    await mount();
    expect(badge(31)!.textContent).toBe('assumed');
    expect(badge(32)!.textContent).toBe('screenshot');
    expect(badge(33)).toBeNull();
    expect(document.querySelectorAll('[data-testid^="ibFillSource-"]')).toHaveLength(2);
    expect(badge(31)!.closest('tr')!.textContent).toContain('2026-12-08');
  });

  it('words the badges in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    try {
      const { LangProvider } = await import('../../i18n');
      await act(async () =>
        root.render(d(LangProvider, null, d(IbFillsPanel, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onChanged: () => {} }))),
      );
      await h.flush();
      expect(badge(31)!.textContent).toBe('가정');
      expect(badge(32)!.textContent).toBe('스크린샷');
    } finally {
      localStorage.removeItem('st-lang');
    }
  });

  it('hands the days to settle to the add dialog', async () => {
    await mount({ warnDays: [{ date: '2026-12-09', assumedFills: 2 }] });
    await h.clickId('ibAddFill');
    expect(document.querySelector('[data-testid="ibFillSettleWarning"]')!.textContent).toBe(
      'Booking this settles 2026-12-09: its 2 assumed fills stop counting. To keep them, use Edit and book on the Pending tab.',
    );
  });

  it('hands the days to the edit dialog too: a fill moved to a day with assumed fills warns', async () => {
    await mount({ warnDays: [{ date: '2026-12-09', assumedFills: null }] });
    await h.clickId('ibFillEdit-33');
    expect(document.querySelector('[data-testid="ibFillSettleWarning"]')).toBeNull();
    await h.type('ibFillDateInput', '2026-12-09');
    expect(document.querySelector('[data-testid="ibFillSettleWarning"]')!.textContent).toContain('Booking this settles 2026-12-09: nothing will be assumed');
  });

  it('hands the settled-by-fills days to the edit and the delete dialogs', async () => {
    await mount({ settledByFills: [{ date: '2026-12-08', fillIds: [33] }] });
    await h.clickId('ibFillDelete-33');
    expect(document.querySelector('[data-testid="ibFillUnsettles"]')!.textContent).toContain('2026-12-08 is settled only by this fill.');
  });

  it('hands the assumed days to the add dialog: a take-profit typed against a filled quarter sell warns', async () => {
    const filled = { ...IB_DAY_FILLED, date: '2026-12-09', rows: IB_DAY_FILLED.rows.map((r) => (r.kind === 'quarter' ? { ...r, outcome: 'filled' as const, fillPrice: '600000' } : r)) };
    await mount({ assumedDays: [filled] });
    await h.clickId('ibAddFill');
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '2');
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(document.querySelector('[data-testid="ibFillSettleWarning"]')!.textContent).toContain('the take-profit order is not assumed filled');
  });

  it('shows no warning without days', async () => {
    await mount();
    await h.clickId('ibAddFill');
    expect(document.querySelector('[data-testid="ibFillSettleWarning"]')).toBeNull();
  });
});
