import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterEach, afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { goOffline } from '../../testing/offline';
import { restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { errorText, fillDialogHelpers, fillDto, installFillDialogStub } from '../../testing/fillDialog';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — same reason
// as in GapEditForm.test.tsx: a hoisted import binds to the real DOM and
// onChange silently breaks.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillDialog } = await import('./FillDialog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let stub: FetchCalls;
let putFailure: { status: number; error: string } | null = null;
let postFailure: { status: number; error: string } | null = null;
let deleteFailure: { status: number; error: string } | null = null;

describe('MrFillDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let saved = 0;
  let closed = 0;

  async function render(props: Record<string, unknown> = {}) {
    await act(async () => {
      root.render(d(MrFillDialog, { runId: 7, onClose: () => (closed += 1), onSaved: () => (saved += 1), ...props }));
    });
  }

  const { type, clickButton } = fillDialogHelpers({ act, stub: () => stub });

  beforeEach(() => {
    putFailure = null;
    postFailure = null;
    deleteFailure = null;
    saved = 0;
    closed = 0;
    stub = installFillDialogStub({
      putFailure: () => putFailure,
      postFailure: () => postFailure,
      deleteFailure: () => deleteFailure,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  // What was pressed, the refusal, and the words shown.
  it.each([
    ['save', 422, 'not-last', 'Only the last fill of a bucket can be deleted.'],
    ['save', 409, 'split-held', 'The run is held for a split. Answer the split first.'],
    ['save', 422, 'weird-code', 'The request failed (weird-code).'],
    ['delete', 422, 'too-many-shares', 'More shares than the position holds.'],
    ['add', 422, 'no-bucket-for-sell', 'No held bucket can cover this sell — check the share count.'],
    ['add', 409, 'run-closed', 'This run is closed: its books can no longer be changed.'],
    ['add', 422, 'fill-date-in-future', 'The trade date is after today (New York time).'],
    ['add', 422, 'choose-bucket', 'The tracker cannot tell which bucket sold this — choose the bucket.'],
  ] as const)('a %s refused as %i %s is worded and keeps the dialog open', async (action, status, error, text) => {
    const failure = { status, error };
    if (action === 'add') {
      postFailure = failure;
      await render();
      await type('manualSharesInput', '3');
      await type('manualPriceInput', '5.00');
      await type('manualDateInput', '2026-11-06');
      await clickButton('Add fill');
    } else {
      if (action === 'save') putFailure = failure;
      else deleteFailure = failure;
      await render({ costPpm: 30, fill: fillDto(), deletable: true });
      await clickButton(action === 'save' ? 'Save' : 'Delete');
      if (action === 'delete') await clickButton('Delete for real');
    }
    expect(errorText()).toBe(text);
    expect(closed).toBe(0);
    expect(saved).toBe(0);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  });

  it('a save with the server unreachable is worded and keeps the dialog open', async () => {
    await render({ costPpm: 30, fill: fillDto(), deletable: true });
    goOffline('PUT');
    await clickButton('Save');
    expect(errorText()).toBe('Could not reach the server. Check the connection and try again.');
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  });

  it('warns about a closed bucket on the edit form and the delete step, and not for an open one', async () => {
    const warning = 'This fill belongs to a closed position. Saving re-derives all later history and may book a cash adjustment.';
    const dialogText = () => document.querySelector('[role="dialog"]')!.textContent ?? '';
    await render({ fill: fillDto(), deletable: true });
    expect(dialogText()).not.toContain('closed position');
    await render({ fill: fillDto(), bucketClosed: true, deletable: true });
    expect(dialogText()).toContain(warning);
    await clickButton('Delete');
    expect(dialogText()).toContain(warning);
  });
});
