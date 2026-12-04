// IbEarlyLossStep: the dates, the two wordings of the accepting button, and busy.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbEarlyLossStep } = await import('./IbEarlyLossStep');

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

describe('IbEarlyLossStep', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let accepted = 0;
  let cancelled = 0;

  const mount = async (over: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbEarlyLossStep, { dates: ['2026-12-09'], deleting: false, busy: false, onAccept: () => (accepted += 1), onCancel: () => (cancelled += 1), ...over }),
      ),
    );
    await h.flush();
  };

  beforeEach(() => {
    accepted = 0;
    cancelled = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('names the dates, offers Save anyway and Cancel, and reports each press', async () => {
    await mount({ dates: ['2026-12-09', '2026-12-10'] });
    expect(document.querySelector('[data-testid="ibEarlyLoss"]')!.textContent).toContain(
      "This change makes the take-profit assumed for 2026-12-09, 2026-12-10 no longer fit the run's fills: it would stop counting.",
    );
    await h.click('Save anyway');
    await h.click('Cancel');
    expect([accepted, cancelled]).toEqual([1, 1]);
  });

  it('words the accepting button "Delete anyway" for a delete', async () => {
    await mount({ deleting: true });
    expect(h.findButton('Delete anyway')).toBeDefined();
    expect(h.findButton('Save anyway')).toBeUndefined();
  });

  it('turns the buttons off while busy', async () => {
    await mount({ busy: true });
    await h.click('Cancel');
    expect(cancelled).toBe(0);
  });
});
