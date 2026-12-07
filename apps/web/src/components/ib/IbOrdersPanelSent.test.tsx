// IbOrdersPanel: what the panel says about the orders it shows and the ones sent (`sent`), blocked or not, and the re-read after a resend.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DETAIL, IB_EXPLAIN, ibPlan } from '../../testing/ib';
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
const BLOCKED: Partial<IbPlanDto> = { blocked: 'no-funds', kind: 'cycle-ended', orders: [], explain: [] };

describe('IbOrdersPanel and the orders that were sent', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changed = 0;

  const render = async (over: Partial<IbRunDetailDto>) => {
    const detail = { ...IB_DETAIL, ...over };
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail, onChanged: () => (changed += 1) }))));
    await h.flush();
  };
  const note = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
  const notes = () => [note('ibOrdersDiffer'), note('ibOrdersNotSent'), note('ibOrdersSentBefore')];

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    changed = 0;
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

  it('not blocked, the sent orders are the same: no note', async () => {
    await render({ sent: 'same' });
    expect(notes()).toEqual([null, null, null]);
  });

  it('not blocked and others were sent: the orders differ', async () => {
    await render({ sent: 'differs' });
    expect(notes()).toEqual([DIFFER, null, null]);
  });

  it('not blocked, final, and none were sent: says so, and that nothing is assumed until they are', async () => {
    await render({ sent: 'none' });
    expect(notes()).toEqual([null, NOT_SENT, null]);
    expect(container.querySelector('button')!.textContent).toBe('Resend to Telegram');
  });

  it('a provisional plan with none sent says only that it is provisional', async () => {
    await render({ sent: 'none', plan: ibPlan({ provisional: true }) });
    expect(notes()).toEqual([null, null, null]);
    expect(note('ibProvisional')).not.toBeNull();
  });

  it('blocked after orders went out this morning: tells the owner to cancel them at the broker', async () => {
    await render({ sent: 'differs', plan: ibPlan(BLOCKED) });
    expect(notes()).toEqual([null, null, SENT_BEFORE]);
    expect(note('ibBlocked')).not.toBeNull();
  });

  it('blocked with the orders never sent or the same: nothing', async () => {
    await render({ sent: 'none', plan: ibPlan(BLOCKED) });
    expect(notes()).toEqual([null, null, null]);
    await render({ sent: 'same', plan: ibPlan(BLOCKED) });
    expect(notes()).toEqual([null, null, null]);
  });

  it('words the three notes in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render({ sent: 'none' });
    expect(note('ibOrdersNotSent')).toBe(lookup('ko', 'ib.ordersNotSent'));
    await render({ sent: 'differs', plan: ibPlan(BLOCKED) });
    expect(note('ibOrdersSentBefore')).toBe(lookup('ko', 'ib.ordersSentBefore'));
    for (const text of [lookup('ko', 'ib.ordersNotSent'), lookup('ko', 'ib.ordersSentBefore')]) expect(text).not.toMatch(/[{}]|ib\./);
  });

  it('a blocked plan keeps the assumed-day steps of its explanation, and shows none when it has none', async () => {
    const steps = [{ code: 'assumed-day' as const, params: { date: '2026-12-07', close: '', high: '', filled: 0, notFilled: 0, uncertain: 0, notPlaced: 0, flag: 'no-close' } }];
    await render({ plan: ibPlan({ ...BLOCKED, explain: steps }) });
    expect(container.querySelectorAll('[data-testid="ibExplain"] li')).toHaveLength(1);
    expect(note('ibExplainTitle')).toBe('How these were computed');
    await render({ plan: ibPlan(BLOCKED) });
    expect(container.querySelector('[data-testid="ibExplain"]')).toBeNull();
    await render({ plan: ibPlan({ explain: IB_EXPLAIN }) });
    expect(container.querySelectorAll('[data-testid="ibExplain"] li')).toHaveLength(12);
  });

  it('a resend asks the page to re-read, a refused one does not', async () => {
    const resend = { method: 'POST' as const, url: '/api/ib/runs/5/resend', status: 200, json: { logId: 31, sent: true, delivered: true } as unknown };
    installFetchStub([resend]);
    await render({ sent: 'differs' });
    await h.click('Resend to Telegram');
    expect(changed).toBe(1);
    expect(note('ibResendNote')).toContain('#31');

    resend.status = 409;
    resend.json = { error: 'ib-nothing-to-send' };
    await h.click('Resend to Telegram');
    expect(changed).toBe(1);
  });
});
