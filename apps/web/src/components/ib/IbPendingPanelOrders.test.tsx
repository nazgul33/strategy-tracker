// IbPendingPanel after a settle: the line that the orders of today were sent, and the refusals that mean the page is stale.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../../testing/dom';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, ibAssumedDetail } from '../../testing/ibAssumed';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');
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

const SENT = 'Today\'s orders are fixed now and went out to Telegram. If Telegram did not take them, the run page says so and offers "Resend to Telegram".';
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], orders: null } as unknown };

describe('IbPendingPanel after an "Edit and book"', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changed = 0;

  const mountDays = async (days: IbAssumedDayDto[]) => {
    const detail = ibAssumedDetail(days);
    setIbTab(days);
    await act(async () => root.render(d(LangProvider, null, d(IbPendingPanel, { runId: 5, detail, onChanged: () => (changed += 1) }))));
    await h.flush();
  };
  const resultLines = () => [...(byId('ibAssumedResult')?.querySelectorAll('p') ?? [])].map((p) => p.textContent);

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    put.status = 201;
    put.json = { ids: [31], orders: null };
    changed = 0;
    resetIbTab();
    installFetchStub([put, ...ibTabRoutes]);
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

  it('"Edit and book" says it on the page when the answer says so', async () => {
    put.json = { ids: [31], orders: 'sent' };
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(h.dialogOpen()).toBe(false);
    expect(resultLines()).toEqual([SENT]);
    expect(changed).toBe(1);
  });

  it('"Edit and book" says nothing of the orders when the answer says nothing of them', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(byId('ibAssumedResult')).toBeNull();
  });

  it.each([
    ['ib-settle-with-later', 'These days can only be booked together with the later assumed days. Reload the page and try again.'],
    ['ib-day-not-assumed', 'That day is not running on assumed fills any more. Reload the page.'],
  ])('%s: the dialog keeps its error and the page re-reads', async (code, text) => {
    put.status = 422;
    put.json = { error: code };
    await mountDays([IB_DAY_FILLED]);
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(h.errorText()).toBe(text);
    expect(changed).toBe(1);
  });

  it('a refusal of "Edit and book" that means the page is stale re-reads it, and the dialog keeps its error', async () => {
    put.status = 422;
    put.json = { error: 'ib-day-not-assumed' };
    await mountDays([IB_DAY_FILLED]);
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(h.errorText()).toBe('That day is not running on assumed fills any more. Reload the page.');
    expect(changed).toBe(1);

    put.json = { error: 'ib-settle-first' };
    await h.submit();
    expect(changed).toBe(1);
  });
});
