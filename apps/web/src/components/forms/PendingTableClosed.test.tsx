// A closed run's pending rows can be rejected, not confirmed: no Confirm button, and a confirm the server refuses
// anyway (the run closed meanwhile) is worded as the closed run.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { restoreFetch } from '../../testing/fetchStub';
import { PENDING_ROW as ROW } from '../../testing/pendingRow';
import { pendingTableHelpers, stubPendingFetch } from '../../testing/pendingTable';

GlobalRegistrator.register();

const { createRoot } = await import('react-dom/client');
const { act, createElement } = await import('react');
const { PendingTable } = await import('./PendingTable');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('PendingTable on a closed run', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let gets = 0;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    gets = 0;
  });

  const { renderTable, clickConfirm } = pendingTableHelpers({
    act,
    createElement,
    PendingTable,
    container: () => container,
    root: () => root,
  });
  const buttons = () => Array.from(container.querySelectorAll('button')).map((b) => b.textContent);

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  it('a row of a closed run offers Reject and no Confirm', async () => {
    stubPendingFetch('not-pending', { ...ROW, runClosed: true }, 409, () => (gets += 1));
    await renderTable(root);
    expect(container.textContent).toContain('AAPL');
    expect(buttons()).toContain('Reject');
    expect(buttons()).not.toContain('Confirm');
  });

  it('a row of an open run keeps both', async () => {
    stubPendingFetch('not-pending', { ...ROW, runClosed: false }, 409, () => (gets += 1));
    await renderTable(root);
    expect(buttons()).toContain('Reject');
    expect(buttons()).toContain('Confirm');
  });

  it('a 409 run-closed on confirm is worded as the closed run, not "Already handled"; the row stays without a reload', async () => {
    stubPendingFetch('run-closed', ROW, 409, () => (gets += 1));
    await renderTable(root);

    await clickConfirm();

    expect(container.textContent).toContain('This run is closed: its books can no longer be changed.');
    expect(container.textContent).not.toContain('Already handled');
    expect(gets).toBe(1);
    expect(container.textContent).toContain('AAPL');
  });
});
