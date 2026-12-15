// VrRunPage: a closed run shows no orders and no write buttons, and the summary shows a close with up to four decimals.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { splitRoute } from '../testing/runSplits';
import { VR_CASH, VR_DETAIL, VR_FILLS, VR_PENDING, vrDetail } from '../testing/vr';
import { vrViewOf } from '../testing/vrPending';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrRunPage } = await import('./VrRun');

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

const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
const closedDetail = () => {
  const open = vrDetail({ buyInstruction: { shares: 203, targetCents: 935_000 } });
  return { ...open, run: { ...open.run, status: 'closed' as const } };
};

describe('VrRunPage closed run', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let detail: unknown;

  const render = async () => {
    await act(async () => root.render(d(VrRunPage, { id: 5 })));
    await flush();
  };
  const press = async (id: string) => {
    await act(async () => (byId(id) as HTMLElement).click());
    await flush();
  };
  const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent);

  beforeEach(() => {
    detail = closedDetail();
    installFetchStub([
      splitRoute(5),
      { url: '/cycles', json: [] },
      { url: '/fills', json: VR_FILLS },
      { url: '/cash', json: VR_CASH },
      {
        url: '/pending/view',
        // The server greys every row of a closed run.
        get json() {
          return vrViewOf(VR_PENDING, 5, { closed: detail !== VR_DETAIL });
        },
      },
      {
        url: '/api/vr/runs/5',
        get json() {
          return detail;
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

  it('a closed run shows no orders and no write buttons', async () => {
    await render();
    expect(byId('vrClosedNoOrders')!.textContent).toBe('This run is closed; it has no orders.');
    for (const id of ['vrBuyInstruction', 'vrBuyLadder', 'vrSellLadder', 'vrLadderNextCycle', 'vrBuyPending']) expect(byId(id)).toBeNull();
    expect(buttons()).not.toContain('Settings');
    expect(byId('uploadScreenshot')).toBeNull();

    expect(byId('vrFillsPanel')).not.toBeNull();
    expect(byId('vrAddFill')).toBeNull();
    expect(document.querySelectorAll('[data-testid^="vrFillEdit-"], [data-testid^="vrFillDelete-"]')).toHaveLength(0);
    expect(document.querySelectorAll('tbody tr')).toHaveLength(VR_FILLS.length);

    await press('vrTab-cash');
    expect(byId('vrCashPanel')).not.toBeNull();
    expect(byId('vrAddCash')).toBeNull();
    expect(document.querySelectorAll('[data-testid^="vrCashEdit-"], [data-testid^="vrCashDelete-"]')).toHaveLength(0);
    expect(document.querySelectorAll('tbody tr')).toHaveLength(VR_CASH.length);
  });

  it('a closed run shows only Reject on its Pending tab, every box greyed; an open run shows Edit too', async () => {
    const whys = () => [...document.querySelectorAll('[data-testid^="vrReviewWhy-"]')].map((el) => el.textContent);
    await render();
    await press('vrTab-pending');
    expect(document.querySelectorAll('[data-testid^="vrPendingEdit-"], [data-testid^="vrPendingConfirm-"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-testid^="vrPendingReject-"]')).toHaveLength(VR_PENDING.length);
    expect(whys()).toEqual(VR_PENDING.map(() => 'this run is closed'));
    expect([...document.querySelectorAll<HTMLInputElement>('[data-testid^="vrReviewBox-"]')].every((box) => box.disabled)).toBe(true);
    expect((byId('vrReviewConfirm') as HTMLButtonElement).disabled).toBe(true);

    detail = VR_DETAIL;
    await render();
    await press('vrTab-pending');
    expect(byId('vrPendingEdit-31')).not.toBeNull();
    expect(document.querySelectorAll('[data-testid^="vrPendingConfirm-"]')).toHaveLength(0);
    expect(whys()).not.toContain('this run is closed');
    expect((byId('vrReviewConfirm') as HTMLButtonElement).disabled).toBe(false);
  });

  it('an open run keeps its buttons', async () => {
    detail = VR_DETAIL;
    await render();
    expect(byId('vrClosedNoOrders')).toBeNull();
    expect(buttons()).toContain('Settings');
    expect(byId('uploadScreenshot')).not.toBeNull();
    expect(byId('vrAddFill')).not.toBeNull();
    expect(byId('vrFillEdit-12')).not.toBeNull();
    await press('vrTab-cash');
    expect(byId('vrAddCash')).not.toBeNull();
  });

  it('close 459950 renders $45.995 in the summary', async () => {
    detail = vrDetail({ lastClose: { date: '2026-12-08', close: '459950' } });
    await render();
    const value = [...byId('vrSummary')!.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === 'Value')!;
    expect(value.nextElementSibling!.nextElementSibling!.textContent).toBe('at $45.995 on 2026-12-08');
  });
});
