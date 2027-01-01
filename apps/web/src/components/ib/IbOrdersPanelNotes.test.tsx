// IbOrdersPanel: what it says about the orders sent (`sent`, `undelivered`), blocked or not, and about a close that is not counted yet.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { IB_DETAIL, IB_RUN, ibPlan } from '../../testing/ib';
import { ibFixed, ibPart } from '../../testing/ibOrdersPanel';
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

const NOT_SENT = 'These orders were not sent.';
const DIFFER = 'The books changed after these orders were sent. They stay as sent; changes apply from the next trading morning.';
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

  const blocked = ibPlan(BLOCKED);
  const uncounted = ibPlan({ notCountedYet: '2026-12-07' });
  const blockedUncounted = ibPlan({ ...BLOCKED, notCountedYet: '2026-12-07' });
  const fixed = ibFixed();

  // The three notes: differ, not sent, not counted yet.
  it.each([
    ['not blocked, the sent orders are the same', { sent: 'same', fixed }, [null, null, null]],
    ['not blocked, others were sent', { sent: 'differs', fixed }, [DIFFER, null, null]],
    ['not blocked, none sent', { sent: 'none' }, [null, NOT_SENT, null]],
    ['blocked after orders went out this morning', { sent: 'differs', fixed, plan: blocked }, [DIFFER, null, null]],
    ['blocked, never sent', { sent: 'none', plan: blocked }, [null, null, null]],
    ['blocked, sent the same', { sent: 'same', fixed, plan: blocked }, [null, null, null]],
    ['a close not counted yet', { sent: 'same', fixed, plan: uncounted }, [null, null, NOT_COUNTED]],
    ['others sent and a close not counted yet', { sent: 'differs', fixed, plan: uncounted }, [DIFFER, null, NOT_COUNTED]],
    ['blocked after orders went out, a close not counted yet', { sent: 'differs', fixed, plan: blockedUncounted }, [DIFFER, null, NOT_COUNTED]],
  ] as [string, Partial<IbRunDetailDto>, (string | null)[]][])('%s: says what holds and nothing else', async (_name, over, expected) => {
    await render(over);
    expect([note('ibOrdersDiffer'), note('ibOrdersNotSent'), note('ibNotCountedYet')]).toEqual(expected);
    const saysBlocked = over.plan?.blocked != null && over.fixed === undefined;
    expect(byId('ibBlocked') !== null).toBe(saysBlocked);
    expect(byId('ibOrderRow') !== null).toBe(!saysBlocked);
    expect(container.querySelector('button')?.textContent ?? null).toBe(over.fixed === undefined ? null : 'Resend to Telegram');
  });

  it('leaves the not-counted-yet line out when the page shows it on the Pending tab', async () => {
    await render({ plan: uncounted }, { hideNotCountedYet: true });
    expect(byId('ibNotCountedYet')).toBeNull();
  });

  it('shows the undelivered line of an active run with a fixed day', async () => {
    await render({ fixed });
    expect(byId('ibOrdersUndelivered')).toBeNull();
    await render({ fixed, undelivered: true });
    const line = byId('ibOrdersUndelivered')!;
    expect(line.textContent).toBe('The orders message for this day did not reach Telegram; press "Resend to Telegram".');
    expect(line.getAttribute('role')).toBe('status');
    expect(line.className).toContain('text-warning');
    // The server refuses to send a paused run's orders again.
    await render({ fixed, undelivered: true, run: { ...IB_RUN, status: 'paused' }, plan: ibPlan({ blocked: 'paused', orders: [], explain: [] }) });
    expect(byId('ibOrdersUndelivered')).toBeNull();
  });

  it('words the notes about the sent orders in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    for (const [id, key, over] of [
      ['ibOrdersNotSent', 'ib.ordersNotSent', { sent: 'none' }],
      ['ibOrdersDiffer', 'ib.ordersDiffer', { sent: 'differs', fixed }],
      ['ibOrdersUndelivered', 'ib.ordersUndelivered', { undelivered: true, fixed }],
      ['ibOrdersUnreadable', 'ib.ordersUnreadable', { fixed: ibFixed({ parts: [ibPart('close', null)] }) }],
      ['ibCancelled', 'ib.cancelled.split', { fixed: ibFixed({ cancelled: { cause: 'split', splitOn: '2026-12-08' } }) }],
      ['ibCancelled', 'ib.cancelled.pause', { fixed: ibFixed({ cancelled: { cause: 'pause' } }) }],
    ] as const) {
      await render(over);
      expect(note(id), key).toBe(lookup('ko', key));
      expect(lookup('ko', key), key).not.toMatch(/[{}]|ib\./);
    }
  });
});
