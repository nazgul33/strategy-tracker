// IbPendingPanel after a settle: the line that the changed orders were sent, and the refusals that mean the page is stale.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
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

const RESENT = 'The orders changed and were sent to Telegram.';
const post = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], resent: false } as unknown };

describe('IbPendingPanel after a settle', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changed = 0;

  const mountDays = async (days: IbAssumedDayDto[]) => {
    const detail = ibAssumedDetail(days);
    setIbTab(days);
    await act(async () => root.render(d(LangProvider, null, d(IbPendingPanel, { runId: 5, detail, onChanged: () => (changed += 1) }))));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const resultLines = () => [...(byId('ibAssumedResult')?.querySelectorAll('p') ?? [])].map((p) => p.textContent);
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    post.status = 200;
    post.json = IB_SETTLE_RESULT;
    put.status = 201;
    put.json = { ids: [31], resent: false };
    changed = 0;
    resetIbTab();
    installFetchStub([put, post, ...ibTabRoutes]);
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

  it('"Filled as assumed" says that the changed orders were sent when the answer says so, and not otherwise', async () => {
    await mountDays([IB_DAY_FILLED]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(resultLines()).not.toContain(RESENT);

    post.json = { ...IB_SETTLE_RESULT, resent: true, delivered: true };
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(resultLines()).toEqual([
      'Booked: 2026-12-07 (2 fills), 2026-12-09 (nothing filled).',
      'Left for you to book: 2026-12-08.',
      RESENT,
    ]);
  });

  it('"Edit and book" says it on the page when the answer says so', async () => {
    put.json = { ids: [31], resent: true, delivered: true };
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(h.dialogOpen()).toBe(false);
    expect(resultLines()).toEqual([RESENT]);
    expect(changed).toBe(1);
  });

  it('"Edit and book" says nothing of the orders when none were sent', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(byId('ibAssumedResult')).toBeNull();
  });

  it('words the line in Korean', () => {
    expect(lookup('ko', 'ib.assumed.resultResent')).toBe('주문이 바뀌어 텔레그램으로 보냈습니다.');
  });

  it.each([
    ['ib-settle-with-later', 'These days can only be booked together with the later assumed days. Reload the page and try again.'],
    ['ib-day-not-assumed', 'That day is not running on assumed fills any more. Reload the page.'],
  ])('%s: the question keeps its error and the page re-reads', async (code, text) => {
    post.status = 422;
    post.json = { error: code };
    await mountDays([IB_DAY_FILLED]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(alertText()).toBe(text);
    expect(changed).toBe(1);
  });

  it('any other refusal leaves the page as it is', async () => {
    post.status = 422;
    post.json = { error: 'ib-settle-flagged-first' };
    await mountDays([IB_DAY_FILLED]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(changed).toBe(0);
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

  it('words the refusal about flagged days with "days that could not be assumed"', async () => {
    const en = lookup('en', 'ibErr.ib-settle-flagged-first');
    expect(en).toBe(
      'Some days could not be assumed, and booking the others first would change the figures. Book those days first, with "Edit and book".',
    );
    expect(lookup('ko', 'ibErr.ib-settle-flagged-first')).toContain('가정하지 못한 날');
    expect(lookup('ko', 'ibErr.ib-settle-flagged-first')).not.toContain('표시된');
  });
});
