// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbCycleEndDto } from '../../api.ib.types';
import en from '../../i18n/en.json';
import ko from '../../i18n/ko.json';
import { CYCLE_END } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCycleEndDialog } = await import('./IbCycleEndDialog');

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

const SAME_DAY = 'Book every other fill of 2026-12-09 before you accept: once cycle 2 has ended, no fill of 2026-12-09 or earlier can be added.';
const LEAVES =
  'Orders were sent for 2026-12-11, 2026-12-14 for cycle 2, which ends before then. Once it has ended, book what filled on those days with "Edit and book" on the Pending tab.';

describe('the same-day and leaves lines of IbCycleEndDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (end: IbCycleEndDto) => {
    await act(async () => root.render(d(IbCycleEndDialog, { end, onAccept: () => {}, onCancel: () => {} })));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('the same-day line names the trading day before the end (the end is 2026-12-10), with no leaves line for leaves: []', async () => {
    await mount({ ...CYCLE_END, leaves: [] });
    expect(byId('ibCycleEndSameDay')!.textContent).toBe(SAME_DAY);
    expect(byId('ibCycleEndLeaves')).toBeNull();
  });

  it('the same-day line steps over a weekend', async () => {
    await mount({ ...CYCLE_END, endsOn: '2026-12-14', leaves: [] });
    expect(byId('ibCycleEndSameDay')!.textContent).toContain('2026-12-11');
  });

  it('the leaves line lists the days orders were sent past the end, and comes before the same-day line', async () => {
    await mount({ ...CYCLE_END, leaves: ['2026-12-11', '2026-12-14'] });
    const leaves = byId('ibCycleEndLeaves')!;
    expect(leaves.textContent).toBe(LEAVES);
    expect(leaves.compareDocumentPosition(byId('ibCycleEndSameDay')!) & 4).toBe(4);
  });

  it('the catalogs carry both texts in en and ko', () => {
    expect(en['ib.cycleEnd.sameDay']).toBe('Book every other fill of {date} before you accept: once cycle {seq} has ended, no fill of {date} or earlier can be added.');
    expect(ko['ib.cycleEnd.sameDay']).toBe('수락하기 전에 {date}의 다른 체결을 모두 먼저 기록하세요. {seq}번째 사이클이 끝나면 {date} 또는 그 이전 날짜의 체결은 추가할 수 없습니다.');
    expect(en['ib.cycleEnd.leaves']).toBe(
      'Orders were sent for {dates} for cycle {seq}, which ends before then. Once it has ended, book what filled on those days with "Edit and book" on the Pending tab.',
    );
    expect(ko['ib.cycleEnd.leaves']).toBe(
      '{dates}에 보낸 주문은 그 전에 끝나는 {seq}번째 사이클의 주문입니다. 사이클이 끝난 뒤 확인 대기 탭의 "수정 후 기록"으로 그날 체결된 것을 기록하세요.',
    );
  });
});
