// IbOrdersPanel and delivery: the undelivered line of the unblocked branch, and the Resend and fetch notes that say logged, not delivered.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DETAIL, ibPlan } from '../../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');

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

const withPlan = (plan: IbPlanDto, over: Partial<IbRunDetailDto> = {}): IbRunDetailDto => ({ ...IB_DETAIL, plan, ...over });
const resend = { method: 'POST' as const, url: '/api/ib/runs/5/resend', status: 200, json: { logId: 31, sent: true, delivered: true } as unknown };
const reference = { method: 'POST' as const, url: '/api/ib/runs/5/reference', status: 200, json: { outcome: 'stored', resent: true, delivered: false } as unknown };

describe('IbOrdersPanel delivery', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (detail: IbRunDetailDto) => {
    await act(async () => root.render(d(IbOrdersPanel, { detail, onChanged: () => {} })));
    await flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const click = async (text: string) => {
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent === text)!.click());
    await flush();
  };

  beforeEach(() => {
    resend.json = { logId: 31, sent: true, delivered: true };
    reference.json = { outcome: 'stored', resent: true, delivered: false };
    installFetchStub([resend, reference]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the undelivered line in the unblocked branch only', async () => {
    await render(IB_DETAIL);
    expect(byId('ibOrdersUndelivered')).toBeNull();
    await render(withPlan(IB_DETAIL.plan, { undelivered: true }));
    const line = byId('ibOrdersUndelivered')!;
    expect(line.textContent).toBe(
      'The last orders message for this day did not reach Telegram; press "Resend to Telegram". Until one hour before the close the app also sends it again every half hour.',
    );
    expect(line.getAttribute('role')).toBe('status');
    expect(line.className).toContain('text-warning');
    await render(withPlan(ibPlan({ blocked: 'unsettled', orders: [], explain: [] }), { undelivered: true }));
    expect(byId('ibBlocked')).not.toBeNull();
    expect(byId('ibOrdersUndelivered')).toBeNull();
  });

  it('Resend answered sent and not delivered shows ib.resendLogged; not sent shows ib.resendNoSend', async () => {
    resend.json = { logId: 31, sent: true, delivered: false };
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect(byId('ibResendNote')!.textContent).toBe('Logged but not delivered to Telegram (entry #31).');
    expect(byId('ibResendNote')!.className).toContain('text-warning');
    resend.json = { logId: 32, sent: false, delivered: false };
    await click('Resend to Telegram');
    expect(byId('ibResendNote')!.textContent).toBe('Nothing was sent to Telegram (entry #32).');
    resend.json = { logId: 33, sent: true, delivered: true };
    await click('Resend to Telegram');
    expect(byId('ibResendNote')!.textContent).toBe('Sent to Telegram (entry #33).');
    expect(byId('ibResendNote')!.className).toContain('text-positive');
  });

  it('a price fetch stored and resent but not delivered shows ib.fetchRef.storedLogged', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    await click('Try fetching the current price');
    expect(byId('ibFetchRefNote')!.textContent).toBe(
      'A pre-market price was stored: the orders are final. They were logged but not delivered to Telegram.',
    );
  });

  it('the Korean of the new keys', () => {
    expect(lookup('ko', 'ib.ordersUndelivered')).toBe(
      '이 날의 마지막 주문 메시지가 텔레그램에 전달되지 않았습니다. "텔레그램으로 다시 보내기"를 누르세요. 장 마감 1시간 전까지는 앱도 30분마다 다시 보냅니다.',
    );
    expect(lookup('ko', 'ib.resendLogged')).toBe('기록했지만 텔레그램으로 전달하지 못했습니다 (#{id}).');
    expect(lookup('ko', 'ib.fetchRef.storedLogged')).toBe(
      '프리마켓 가격을 저장했습니다. 주문 내용이 최종 확정되었습니다. 주문은 기록했지만 텔레그램으로 전달하지 못했습니다.',
    );
  });
});
