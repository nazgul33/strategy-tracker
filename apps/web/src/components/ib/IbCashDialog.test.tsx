// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { goOffline } from '../../testing/offline';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCashDialog } = await import('./IbCashDialog');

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

const post = { method: 'POST' as const, url: '/corrections', status: 201, json: { id: 30 } as unknown };

describe('IbCashDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;

  const mount = async () => {
    await act(async () =>
      root.render(d(IbCashDialog, { runId: 5, today: '2026-12-09', onClose: () => (closed += 1), onSaved: () => (saved += 1) })),
    );
    await h.flush();
  };

  beforeEach(() => {
    post.status = 201;
    post.json = { id: 30 };
    closed = 0;
    saved = 0;
    calls = installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('starts on today with the amount focused', async () => {
    await mount();
    expect(h.value('ibCashDateInput')).toBe('2026-12-09');
    expect(document.activeElement).toBe(elementByTestId('ibCashAmountInput'));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Cash adjustment');
  });

  it('sends an amount of -12.34 as -1234 cents', async () => {
    await mount();
    await h.type('ibCashAmountInput', '-12.34');
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/corrections');
    expect(calls[0]!.body).toEqual({ kind: 'cash', effectiveOn: '2026-12-09', amountCents: -1234 });
    expect(saved).toBe(1);
    expect(closed).toBe(1);
  });

  it('sends a positive amount, the typed date and the note', async () => {
    await mount();
    await h.type('ibCashAmountInput', '100');
    await h.type('ibCashDateInput', '2026-12-01');
    await h.type('ibCashNoteInput', '  dividend  ');
    await h.submit();
    expect(calls[0]!.body).toEqual({ kind: 'cash', effectiveOn: '2026-12-01', amountCents: 10_000, note: 'dividend' });
  });

  const AMOUNTS: [string, number][] = [
    ['+50.00', 5000],
    ['1,000', 100_000],
    ['-1,234.56', -123_456],
    ['+1,000.5', 100_050],
    ['  -12.34  ', -1234],
  ];
  for (const [typed, cents] of AMOUNTS) {
    it(`reads "${typed}" as ${cents} cents`, async () => {
      await mount();
      await h.type('ibCashAmountInput', typed);
      await h.submit();
      expect(calls).toHaveLength(1);
      expect((calls[0]!.body as { amountCents: number }).amountCents).toBe(cents);
    });
  }

  const CHECKS: [string, string, string, string][] = [
    ['zero', '0', '2026-12-09', 'ib.invalidCashAmount'],
    ['plus zero', '+0.00', '2026-12-09', 'ib.invalidCashAmount'],
    ['negative zero', '-0.00', '2026-12-09', 'ib.invalidCashAmount'],
    ['text', 'abc', '2026-12-09', 'ib.invalidCashFormat'],
    ['two signs', '+-5', '2026-12-09', 'ib.invalidCashFormat'],
    ['a misplaced comma', '1,00', '2026-12-09', 'ib.invalidCashFormat'],
    ['a blank amount', '', '2026-12-09', 'ib.invalidCashFormat'],
    ['an amount too large for the books', '21474836.48', '2026-12-09', 'ib.cashAmountTooLarge'],
    ['a blank date', '5', '', 'manualInvalidDate'],
  ];
  for (const [name, amount, date, key] of CHECKS) {
    it(`refuses ${name} without a request`, async () => {
      await mount();
      await h.type('ibCashAmountInput', amount);
      await h.type('ibCashDateInput', date);
      await h.submitForm();
      expect(calls).toHaveLength(0);
      expect(h.errorText()).toBe(lookup('en', key));
      expect(saved).toBe(0);
    });
  }

  it('words a server refusal and keeps the dialog open', async () => {
    post.status = 422;
    post.json = { error: 'ib-negative-cash' };
    await mount();
    await h.type('ibCashAmountInput', '-5000');
    await h.submit();
    expect(h.errorText()).toBe('This change would leave the cycle with less than $0 in cash. Check the buys that come after it.');
    expect(h.dialogOpen()).toBe(true);
    expect(saved).toBe(0);
  });

  it('words an unreachable server', async () => {
    await mount();
    await h.type('ibCashAmountInput', '5');
    goOffline('POST', '/corrections');
    await h.submit();
    expect(h.errorText()).toBe('Could not reach the server. Check the connection and try again.');
  });

  it('ignores Escape', async () => {
    await mount();
    await h.type('ibCashAmountInput', '5');
    await h.pressEscape();
    expect(h.dialogOpen()).toBe(true);
    expect(h.value('ibCashAmountInput')).toBe('5');
    expect(closed).toBe(0);
  });
});
