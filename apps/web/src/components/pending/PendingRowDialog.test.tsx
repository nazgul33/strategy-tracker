// PendingRowDialog: the shared edit dialog: one save at a time, a 409 that closes it at once, the alert role and the slot for more fields.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { ApiError } from '../../api';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PendingRowDialog } = await import('./PendingRowDialog');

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

const ROW = { side: 'buy' as const, shares: 3, price: '443900', fee: null, filledOn: '2026-12-08' };

describe('PendingRowDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let events: string[];
  let saves: unknown[];
  let outcome: () => Promise<void>;
  let keepOpen: boolean;

  const mount = async () => {
    await act(async () =>
      root.render(
        d(PendingRowDialog<{ shares: number }>, {
          testIdPrefix: 'xPending',
          titleKey: 'vr.pendingEditTitle',
          feeHintKey: 'vr.pendingFeeHint',
          errorPrefix: 'vrErr',
          costPpm: 700,
          row: ROW,
          check: (_t, text) => (text.shares === 'bad' ? { error: 'Bad shares.' } : { value: { shares: Number(text.shares) } }),
          save: (value) => {
            saves.push(value);
            return outcome();
          },
          extra: d('p', { 'data-testid': 'extra' }, 'more'),
          keepOpenOnSplit409: keepOpen,
          onClose: () => events.push('close'),
          onSaved: () => events.push('saved'),
          onStale: (message?: string) => events.push(message === undefined ? 'stale' : `stale:${message}`),
        }),
      ),
    );
    await h.flush();
  };

  beforeEach(() => {
    events = [];
    saves = [];
    outcome = async () => {};
    keepOpen = false;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('prefills the fields under the prefix, shows the extra slot and saves the checked value', async () => {
    await mount();
    expect(h.value('xPendingPriceInput')).toBe('44.3900');
    expect(h.value('xPendingDateInput')).toBe('2026-12-08');
    expect(document.querySelector('[data-testid="extra"]')!.textContent).toBe('more');
    await h.submit();
    expect(saves).toEqual([{ shares: 3 }]);
    expect(events).toEqual(['saved', 'close']);
  });

  it('shows a failed client check with the alert role and sends nothing', async () => {
    await mount();
    await h.type('xPendingSharesInput', 'bad');
    await h.submitForm();
    expect(saves).toEqual([]);
    expect(h.errorText()).toBe('Bad shares.');
    expect(document.querySelector('[data-testid="error"]')!.getAttribute('role')).toBe('alert');
  });

  it('two submits before the page has drawn the first save once', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    outcome = () => gate;
    await mount();
    const form = document.querySelector('[role="dialog"] form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(saves).toHaveLength(1);
    await act(async () => release());
    await h.flush();
    expect(events).toEqual(['saved', 'close']);
  });

  it('a 409 closes at once and hands the worded reason on', async () => {
    outcome = () => Promise.reject(new ApiError(409, 'vr-not-pending', {}));
    await mount();
    await h.submit();
    expect(events).toEqual(['stale:This fill is no longer waiting: it was already confirmed or rejected.', 'close']);
  });

  it('a split hold (409) closes at once like any 409 by default', async () => {
    outcome = () => Promise.reject(new ApiError(409, 'split-held', {}));
    await mount();
    await h.submit();
    expect(events).toEqual(['stale:The run is held for a split. Answer the split first.', 'close']);
  });

  it('with keepOpenOnSplit409 a split hold (409) stays open as a refusal and closing reports nothing', async () => {
    keepOpen = true;
    outcome = () => Promise.reject(new ApiError(409, 'split-held', {}));
    await mount();
    await h.submit();
    expect(events).toEqual([]);
    expect(h.errorText()).toBe('The run is held for a split. Answer the split first.');
    await h.click('Cancel');
    expect(events).toEqual(['close']);
  });

  it('a failure that is no refusal stays open and closing reports a stale row', async () => {
    outcome = () => Promise.reject(new ApiError(500, 'http-500', {}));
    await mount();
    await h.submit();
    expect(events).toEqual([]);
    await h.click('Cancel');
    expect(events).toEqual(['stale', 'close']);
  });
});
