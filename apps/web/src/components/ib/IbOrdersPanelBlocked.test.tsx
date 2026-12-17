// IbOrdersPanel: the blocked text of an unsettled plan, with and without the day whose close it waits for.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { IB_DETAIL, ibPlan } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');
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

describe('IbOrdersPanel blocked text of an unsettled plan', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (plan: IbPlanDto) => {
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail: { ...IB_DETAIL, plan }, onChanged: () => {} }))));
    await h.flush();
  };
  const blocked = () => container.querySelector('[data-testid="ibBlocked"]')!.textContent;
  const unsettled = (over: Partial<IbPlanDto>) => ibPlan({ blocked: 'unsettled', kind: 'cycle-ended', orders: [], explain: [], ...over });

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-lang');
  });

  it('an unsettled plan with waitingClose shows ib.blocked.unsettledClose with the day; without it ib.blocked.unsettled', async () => {
    await render(unsettled({ waitingClose: '2026-12-07' }));
    expect(blocked()).toBe(
      'The cycle looks finished, but the close of 2026-12-07 is not stored yet. "Edit and book" can settle that day now, and "Confirm checked" on the Pending tab once its close is stored. The next cycle\'s orders go out once the day is settled or its close is stored.',
    );
    await render(unsettled({ waitingClose: null }));
    expect(blocked()).toBe(lookup('en', 'ib.blocked.unsettled'));
  });

  it('words the close wait in Korean, and never shows it on another blocked plan', async () => {
    expect(lookup('ko', 'ib.blocked.unsettledClose')).toBe(
      '사이클이 끝난 것으로 보이지만 {day} 종가가 아직 저장되지 않았습니다. "수정 후 기록"으로 그날을 지금 확정할 수 있고, 종가가 저장된 뒤에는 확인 대기 탭의 "선택 항목 확인"으로 확정할 수 있습니다. 다음 사이클의 주문은 그날이 확정되거나 종가가 저장되면 나갑니다.',
    );
    await render(ibPlan({ blocked: 'no-funds', orders: [], explain: [], lastClose: null, ref: null, waitingClose: '2026-12-07' }));
    expect(blocked()).toBe(lookup('en', 'ib.blocked.noFunds'));
  });
});
