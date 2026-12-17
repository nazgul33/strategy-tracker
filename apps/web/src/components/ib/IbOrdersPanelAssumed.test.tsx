// IbOrdersPanel: the note that the shown orders differ from the sent ones, and the note of a close that is not counted yet.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../../api.ib.types';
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

const DIFFER = "These differ from the orders last sent for this day. Tomorrow's assumption uses the sent ones; resend to replace them.";
const NOT_COUNTED = "The close of 2026-12-07 is not stored yet, so that day's fills are not counted yet.";

describe('IbOrdersPanel notes around an assumed day', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (over: Partial<IbRunDetailDto>) => {
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail: { ...IB_DETAIL, ...over }, onChanged: () => {} }))));
    await h.flush();
  };
  const differ = () => container.querySelector('[data-testid="ibOrdersDiffer"]');
  const notCounted = () => container.querySelector('[data-testid="ibNotCountedYet"]');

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

  it('says nothing when the orders are the sent ones and every close is counted', async () => {
    await render({});
    expect(differ()).toBeNull();
    expect(notCounted()).toBeNull();
  });

  it('says that the orders differ from the sent ones, next to the orders', async () => {
    await render({ sent: 'differs' });
    expect(differ()!.textContent).toBe(DIFFER);
    expect(container.querySelector('[data-testid="ibOrderRow"]')).not.toBeNull();
    expect(notCounted()).toBeNull();
  });

  it('says that a close is not counted yet', async () => {
    await render({ plan: ibPlan({ notCountedYet: '2026-12-07' }) });
    expect(notCounted()!.textContent).toBe(NOT_COUNTED);
    expect(differ()).toBeNull();
  });

  it('says both when both hold', async () => {
    await render({ sent: 'differs', plan: ibPlan({ notCountedYet: '2026-12-07' }) });
    expect(differ()!.textContent).toBe(DIFFER);
    expect(notCounted()!.textContent).toBe(NOT_COUNTED);
  });

  it('leaves the not-counted-yet line out when the page shows it on the Pending tab', async () => {
    const detail = { ...IB_DETAIL, plan: ibPlan({ notCountedYet: '2026-12-07' }) };
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail, onChanged: () => {}, hideNotCountedYet: true }))));
    await h.flush();
    expect(notCounted()).toBeNull();
  });

  it('on a blocked plan says no "differ" note (its own note is in IbOrdersPanelSent.test.tsx), but still says that a close is not counted', async () => {
    await render({ sent: 'differs', plan: ibPlan({ blocked: 'no-funds', kind: 'cycle-ended', orders: [], explain: [], notCountedYet: '2026-12-07' }) });
    expect(differ()).toBeNull();
    expect(notCounted()!.textContent).toBe(NOT_COUNTED);
    expect(container.querySelector('[data-testid="ibBlocked"]')).not.toBeNull();
  });

  it('words the blocked text of an unsettled cycle as the Telegram line does, without its "on the run page"', async () => {
    expect(lookup('en', 'ib.blocked.unsettled')).toBe(
      'The cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them to start the next cycle.',
    );
    expect(lookup('ko', 'ib.blocked.unsettled')).toBe(
      '사이클이 끝난 것으로 보이지만 그 전에 체결 여부를 가정하고 있는 날이나 가정한 분할이 아직 확정되지 않았습니다. 확정하면 다음 사이클이 시작됩니다.',
    );
  });

  it('words the differing note in Korean without a placeholder left', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render({ sent: 'differs' });
    const text = differ()!.textContent!;
    expect(text).toBe(lookup('ko', 'ib.ordersDiffer'));
    expect(text).not.toMatch(/[{}]|ib\./);
  });
});
