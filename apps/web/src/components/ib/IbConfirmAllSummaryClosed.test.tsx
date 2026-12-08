// The Confirm all summary words a row refused ib-run-closed-after with the day the run was closed.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbConfirmAllResult } from '../../api.ib.pending.types';
import { CONFIRM_ALL_QUIET, IB_PENDING_BY_LABEL } from '../../testing/ibPending';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbConfirmAllSummary } = await import('./IbConfirmAllSummary');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const MAIN = IB_PENDING_BY_LABEL['as-expected'];
const RESULT: IbConfirmAllResult = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, ...CONFIRM_ALL_QUIET, resent: false, delivered: false };

describe('IbConfirmAllSummary: a row refused after the close', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('a refused ib-run-closed-after row with closedOn shows the full text with the date, no placeholder', async () => {
    await act(async () => root.render(d(IbConfirmAllSummary, { result: { ...RESULT, refused: [{ id: 41, error: 'ib-run-closed-after', closedOn: '2026-12-09' }] }, rows: [MAIN] })));
    const refused = container.querySelector('[data-testid="ibConfirmAllRefused"]')!.textContent;
    expect(refused).toContain('This run was closed on 2026-12-09: nothing dated after that day can be booked or changed.');
    expect(refused).not.toContain('{');
  });
});
