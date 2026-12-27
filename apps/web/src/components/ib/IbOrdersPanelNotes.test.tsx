// IbOrdersPanel: what it says about the orders it shows and the ones sent (`sent`, `undelivered`), blocked or not, and about a close that is not
// counted yet.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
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

const NOT_SENT = 'These orders were not sent. Nothing will be assumed for this day until they are sent.';
const SENT_BEFORE = "Orders were sent for this day before this changed. Cancel them at your broker; if they stand, tomorrow's assumption counts them.";
const DIFFER = "These differ from the orders last sent for this day. Tomorrow's assumption uses the sent ones; resend to replace them.";
const NOT_COUNTED = "The close of 2026-12-07 is not stored yet, so that day's fills are not counted yet.";
const BLOCKED: Partial<IbPlanDto> = { blocked: 'no-funds', kind: 'cycle-ended', orders: [], explain: [] };

describe('IbOrdersPanel notes', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (over: Partial<IbRunDetailDto>, props: { hideNotCountedYet?: boolean } = {}) => {
    const detail = { ...IB_DETAIL, ...over };
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail, onChanged: () => {}, ...props }))));
    await h.flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const note = (id: string) => byId(id)?.textContent ?? null;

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

  const provisional = ibPlan({ provisional: true });
  const blocked = ibPlan(BLOCKED);
  const uncounted = ibPlan({ notCountedYet: '2026-12-07' });
  const blockedUncounted = ibPlan({ ...BLOCKED, notCountedYet: '2026-12-07' });

  // The four notes: differ, not sent, sent before, not counted yet.
  it.each([
    ['not blocked, the sent orders are the same', { sent: 'same' }, [null, null, null, null]],
    ['not blocked, others were sent', { sent: 'differs' }, [DIFFER, null, null, null]],
    ['not blocked, final, none sent', { sent: 'none' }, [null, NOT_SENT, null, null]],
    ['provisional, none sent', { sent: 'none', plan: provisional }, [null, null, null, null]],
    ['blocked after orders went out this morning', { sent: 'differs', plan: blocked }, [null, null, SENT_BEFORE, null]],
    ['blocked, never sent', { sent: 'none', plan: blocked }, [null, null, null, null]],
    ['blocked, sent the same', { sent: 'same', plan: blocked }, [null, null, null, null]],
    ['a close not counted yet', { plan: uncounted }, [null, null, null, NOT_COUNTED]],
    ['others sent and a close not counted yet', { sent: 'differs', plan: uncounted }, [DIFFER, null, null, NOT_COUNTED]],
    ['blocked after orders went out, a close not counted yet', { sent: 'differs', plan: blockedUncounted }, [null, null, SENT_BEFORE, NOT_COUNTED]],
  ] as [string, Partial<IbRunDetailDto>, (string | null)[]][])('%s: says what holds and nothing else', async (_name, over, expected) => {
    await render(over);
    expect([note('ibOrdersDiffer'), note('ibOrdersNotSent'), note('ibOrdersSentBefore'), note('ibNotCountedYet')]).toEqual(expected);
    const isBlocked = over.plan?.blocked != null;
    expect(byId('ibBlocked') !== null).toBe(isBlocked);
    expect(byId('ibOrderRow') !== null).toBe(!isBlocked);
    expect(byId('ibProvisional') !== null).toBe(over.plan?.provisional === true);
    expect(container.querySelector('button')?.textContent ?? null).toBe(isBlocked ? null : 'Resend to Telegram');
  });

  it('leaves the not-counted-yet line out when the page shows it on the Pending tab', async () => {
    await render({ plan: uncounted }, { hideNotCountedYet: true });
    expect(byId('ibNotCountedYet')).toBeNull();
  });

  it('shows the undelivered line in the unblocked branch only', async () => {
    await render({});
    expect(byId('ibOrdersUndelivered')).toBeNull();
    await render({ undelivered: true });
    const line = byId('ibOrdersUndelivered')!;
    expect(line.textContent).toBe(
      'The last orders message for this day did not reach Telegram; press "Resend to Telegram". Until one hour before the close the app also sends it again every half hour.',
    );
    expect(line.getAttribute('role')).toBe('status');
    expect(line.className).toContain('text-warning');
    await render({ plan: ibPlan({ blocked: 'unsettled', orders: [], explain: [] }), undelivered: true });
    expect(byId('ibBlocked')).not.toBeNull();
    expect(byId('ibOrdersUndelivered')).toBeNull();
  });

  it('words the notes about the sent orders in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    for (const [id, key, over] of [
      ['ibOrdersNotSent', 'ib.ordersNotSent', { sent: 'none' }],
      ['ibOrdersSentBefore', 'ib.ordersSentBefore', { sent: 'differs', plan: blocked }],
      ['ibOrdersDiffer', 'ib.ordersDiffer', { sent: 'differs' }],
    ] as const) {
      await render(over);
      expect(note(id), key).toBe(lookup('ko', key));
      expect(lookup('ko', key), key).not.toMatch(/[{}]|ib\./);
    }
    expect(lookup('ko', 'ib.blocked.unsettledClose')).toBe(
      '사이클이 끝난 것으로 보이지만 {day} 종가가 아직 저장되지 않았습니다. "수정 후 기록"으로 그날을 지금 확정할 수 있고, 종가가 저장된 뒤에는 확인 대기 탭의 "선택 항목 확인"으로 확정할 수 있습니다. 다음 사이클의 주문은 그날이 확정되거나 종가가 저장되면 나갑니다.',
    );
  });
});
