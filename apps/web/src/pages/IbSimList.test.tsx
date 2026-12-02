// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSimListItemDto } from '../api.ib.sim.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../api.call');
const { resetDefaultCostMemo } = await import('../defaultcost');
const { IbSimPage } = await import('./IbSim');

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

const ITEM = (id: number, over: Partial<IbSimListItemDto> = {}): IbSimListItemDto => ({
  id, ticker: 'LABU', from: '2025-01-02', to: '2025-12-31', poolCents: 1_000_000, resultCents: 125_050, createdAt: '2026-12-01T10:00:00Z', ...over,
});

function stubs(lists: IbSimListItemDto[][], remove?: (id: number) => Promise<void>) {
  const log: string[] = [];
  let listCalls = 0;
  const unused = async () => {
    throw new Error('not used');
  };
  return {
    log,
    bars: { ready: unused, collect: unused } as never,
    sims: {
      list: async () => {
        listCalls += 1;
        return lists[Math.min(listCalls - 1, lists.length - 1)]!;
      },
      get: unused,
      dailyPrices: unused,
      run: unused,
      remove: async (id: number) => {
        log.push(`remove ${id}`);
        await remove?.(id);
      },
    } as never,
  };
}

describe('IbSimPage stored simulations', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (s: ReturnType<typeof stubs>) => {
    await act(async () => root.render(d(IbSimPage, { bars: s.bars, sims: s.sims })));
    await h.flush();
  };
  const click = async (selector: string) => {
    await act(async () => (document.querySelector(selector) as HTMLElement).click());
    await h.flush();
  };
  const rows = () => [...document.querySelectorAll('[data-testid^="ibSimRow-"]')];
  const dialog = () => document.querySelector('[role="dialog"]');
  const alerts = () => [...document.querySelectorAll('[role="alert"]')];

  beforeEach(() => {
    resetDefaultCostMemo();
    installFetchStub([{ url: '/api/settings', json: { defaultCostPpm: 700 } }]);
    window.location.hash = '#/ib/sim';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    window.location.hash = '';
  });

  it('the list shows the stored sims newest first; delete asks once and reads the list again', async () => {
    const s = stubs([[ITEM(9, { resultCents: -5_000 }), ITEM(4)], [ITEM(4)]]);
    await mount(s);
    expect(document.body.textContent).toContain('Stored simulations');
    expect(rows().map((r) => r.getAttribute('data-testid'))).toEqual(['ibSimRow-9', 'ibSimRow-4']);
    const first = rows()[0]!;
    expect(first.querySelector('a')!.getAttribute('href')).toBe('#/ib/sim/9');
    expect(first.textContent).toContain('LABU');
    expect(first.textContent).toContain('2025-01-02 → 2025-12-31');
    expect(first.textContent).toContain('$10,000.00');
    expect(first.textContent).toContain('-$50.00');
    expect(rows()[1]!.textContent).toContain('+$1,250.50');

    await click('[data-testid="ibSimDelete-9"]');
    expect(dialog()!.textContent).toContain('Delete simulation #9? This cannot be undone.');
    expect(s.log).not.toContain('remove 9');
    await click('[data-testid="ibSimDeleteConfirm"]');
    expect(s.log.filter((l) => l === 'remove 9')).toHaveLength(1);
    expect(dialog()).toBeNull();
    expect(rows().map((r) => r.getAttribute('data-testid'))).toEqual(['ibSimRow-4']);
  });

  it('an empty list says so', async () => {
    await mount(stubs([[]]));
    expect(document.body.textContent).toContain('No simulation is stored yet.');
  });

  it('while the delete request runs Cancel and the X are disabled, Confirm does not send again and Escape does nothing', async () => {
    let finish!: () => void;
    const s = stubs([[ITEM(9)], []], () => new Promise<void>((res) => (finish = res)));
    await mount(s);
    await click('[data-testid="ibSimDelete-9"]');
    await click('[data-testid="ibSimDeleteConfirm"]');
    expect(s.log).toEqual(['remove 9']);

    const buttons = [...dialog()!.querySelectorAll('button')] as HTMLButtonElement[];
    const cancel = buttons.find((b) => b.textContent === 'Cancel')!;
    const x = buttons.find((b) => b !== cancel && b.getAttribute('data-testid') !== 'ibSimDeleteConfirm')!;
    expect(cancel.disabled).toBe(true);
    expect(x.disabled).toBe(true);
    await click('[data-testid="ibSimDeleteConfirm"]');
    expect(s.log).toEqual(['remove 9']);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(dialog()).not.toBeNull();

    await act(async () => finish());
    await h.flush();
    expect(dialog()).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it('a failed delete shows its error by the list, not in the form, and reads the list again', async () => {
    const s = stubs([[ITEM(9)], [ITEM(9)]], async () => {
      throw new ApiError(404, 'not-found');
    });
    await mount(s);
    await click('[data-testid="ibSimDelete-9"]');
    await click('[data-testid="ibSimDeleteConfirm"]');
    expect(dialog()).toBeNull();
    expect(alerts()).toHaveLength(1);
    const formCard = document.querySelector('[data-testid="ibSimRun"]')!.closest('.max-w-3xl')!;
    expect(formCard.querySelector('[role="alert"]')).toBeNull();
    const listAlert = alerts()[0]!;
    expect(listAlert.closest('table')).toBeNull();
    expect(listAlert.parentElement!.contains(document.querySelector('[data-testid="ibSimRow-9"]'))).toBe(true);
    expect(rows()).toHaveLength(1);
  });
});
