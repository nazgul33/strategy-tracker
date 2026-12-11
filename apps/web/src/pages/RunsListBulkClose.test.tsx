// The bulk close dialog (a list of mean-reversion runs) says the open orders are cancelled.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunDto } from '../api.types';
import { lookup } from '../i18n/catalog';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RunsListPage } = await import('./RunsList');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const RUN: RunDto = {
  id: 1, strategyKey: 'mean-reversion', ticker: 'QQQ', name: 'Test run', poolCents: 100_000, costPpm: 700,
  buyGapPpm: 25_000, sellGapPpm: 10_000, cutLossPpm: 35_000, status: 'active', stateJson: '{}', createdAt: '2026-11-01T00:00:00Z',
};

async function flush() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}

describe('RunsListPage bulk close', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(async () => {
    installFetchStub([
      { method: 'POST', url: '/api/runs/bulk-status', json: { updated: 1, cancelledOrders: 2 } },
      { url: '/api/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/runs', json: [RUN] },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(React.createElement(RunsListPage)));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('asks with the order cancel in the words', async () => {
    await act(async () => (container.querySelector('input[aria-label="Test run"]') as HTMLInputElement).click());
    const close = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Close (1)');
    await act(async () => close!.click());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Closing is final. Close 1 runs? Their open orders are cancelled here; cancel any still live at your broker.',
    );
  });

  it('is worded in Korean', () => {
    expect(lookup('ko', 'bulkCloseConfirm', { count: 3 })).toBe(
      '종료는 되돌릴 수 없습니다. 3개 런을 종료할까요? 미체결 주문은 여기서 취소되니 증권사에 아직 남아 있는 주문도 취소하세요.',
    );
  });
});
