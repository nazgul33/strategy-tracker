// IbFillDialog: first focus, focus with the step, and Escape.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillDialog } = await import('./IbFillDialog');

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

describe('IbFillDialog focus and Escape', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let closed = 0;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onClose: () => (closed += 1), onSaved: () => {}, ...props }),
      ),
    );
    await h.flush();
  };

  beforeEach(() => {
    closed = 0;
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('focuses the side select first, in add and in edit mode', async () => {
    await mount();
    expect(document.activeElement).toBe(elementByTestId('ibFillSideSelect'));
    await act(async () => root.render(null));
    await mount({ fill: IB_FILLS[0] });
    expect(document.activeElement).toBe(elementByTestId('ibFillSideSelect'));
  });

  it('moves focus with the step: to Cancel on the delete step, and back to the side select', async () => {
    await mount({ fill: IB_FILLS[0] });
    await h.clickId('ibFillDeleteBtn');
    expect(document.activeElement).toBe(h.button('Cancel'));
    await h.click('Cancel');
    expect(document.activeElement).toBe(elementByTestId('ibFillSideSelect'));
  });

  it('ignores Escape on the form and keeps the typed values', async () => {
    await mount();
    await h.type('ibFillSharesInput', '7');
    await h.pressEscape();
    expect(h.dialogOpen()).toBe(true);
    expect(h.value('ibFillSharesInput')).toBe('7');
    expect(closed).toBe(0);
  });

  it('ignores Escape on the delete step', async () => {
    await mount({ fill: IB_FILLS[0], startOnDelete: true });
    expect(document.activeElement).toBe(h.button('Cancel'));
    await h.pressEscape();
    expect(h.dialogOpen()).toBe(true);
    expect(h.findButton('Delete for real')).toBeDefined();
    expect(closed).toBe(0);
  });
});
