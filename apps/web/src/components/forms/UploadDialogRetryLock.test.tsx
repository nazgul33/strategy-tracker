import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { button } from '../../testing/fillDialog';
import { holdNext } from '../../testing/holdFetch';
import { imageFile, pickFiles, stubUploads } from '../../testing/upload';
import type { UploadAnswer } from '../../testing/upload';
import type { UploadCloseOutcome as Outcome } from './UploadDialog';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — see PendingTable.test.tsx.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { UploadDialog } = await import('./UploadDialog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SELL_ROW = {
  id: 2,
  runId: 7,
  captureId: 3,
  side: 'sell',
  ticker: 'NVDA',
  shares: 10,
  price: '134.05',
  fee: null,
  filledOn: '2026-11-23',
  detectedFilledOn: '2026-11-23',
  status: 'pending',
  needsBucket: true,
  dateAfterToday: false,
  mergeHint: false,
};
const WAITING: UploadAnswer = { json: { events: [{ type: 'outcome', runId: 7, ticker: 'NVDA', outcome: { pending: [SELL_ROW] } }] } };
const DUPLICATE: UploadAnswer = { json: { events: [{ type: 'outcome', runId: 7, ticker: 'NVDA', outcome: 'duplicate' }] } };

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const has = (testId: string) => document.querySelector(`[data-testid="${testId}"]`) !== null;
const disabled = (el: Element) => (el as HTMLButtonElement).disabled;

describe('UploadDialog while a Retry runs', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let closes: Outcome[];

  beforeEach(async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    closes = [];
    installFetchStub([]);
    await act(async () => {
      root.render(d(UploadDialog, { target: { runId: 7 }, onClose: (o: Outcome) => closes.push(o) }));
    });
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

  // Two files: the first reaches Pending, the second's connection drops. Returns the gate of the retry of the second.
  async function retryHeld(answers: UploadAnswer[]) {
    stubUploads(answers);
    await pickFiles(act, [imageFile('a.png'), imageFile('b.png')]);
    const submit = elementByTestId('uploadSubmit') as HTMLButtonElement;
    await act(async () => submit.focus());
    await act(async () => submit.click());
    await flush();
    const held = holdNext('POST', '/api/captures');
    await act(async () => button('Retry').click());
    await flush();
    return held;
  }

  const escape = () =>
    act(async () => {
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });

  it('Escape, the backdrop and the ✕ do nothing, and the ✕ and the footer buttons are disabled', async () => {
    const held = await retryHeld([WAITING, 'network-error', DUPLICATE]);
    await escape();
    await act(async () => (container.querySelector('[role=dialog]') as HTMLElement).click());
    await act(async () => button('✕').click());
    expect(closes).toEqual([]);
    expect(disabled(button('✕'))).toBe(true);
    expect(disabled(elementByTestId('uploadGoToPending'))).toBe(true);
    await act(async () => (elementByTestId('uploadGoToPending') as HTMLButtonElement).click());
    expect(closes).toEqual([]);
    held.release();
    await flush();
  });

  it('the Close button is disabled too when nothing reached Pending', async () => {
    const held = await retryHeld([DUPLICATE, 'network-error', DUPLICATE]);
    expect(has('uploadClose')).toBe(true);
    expect(disabled(elementByTestId('uploadClose'))).toBe(true);
    await act(async () => (elementByTestId('uploadClose') as HTMLButtonElement).click());
    expect(closes).toEqual([]);
    held.release();
    await flush();
  });

  it('when the retry settles the popup unlocks: Escape, the ✕ and Close work', async () => {
    const held = await retryHeld([DUPLICATE, 'network-error', DUPLICATE]);
    held.release();
    await flush();
    expect(disabled(button('✕'))).toBe(false);
    expect(disabled(elementByTestId('uploadClose'))).toBe(false);
    await escape();
    expect(closes).toEqual([{ uploaded: true, goToPending: false }]);
    await act(async () => (elementByTestId('uploadClose') as HTMLButtonElement).click());
    expect(closes.length).toBe(2);
  });

  it('a retry that fails again unlocks the popup as well', async () => {
    const held = await retryHeld([DUPLICATE, 'network-error', 'network-error']);
    held.release();
    await flush();
    expect(disabled(elementByTestId('uploadClose'))).toBe(false);
    expect(disabled(button('✕'))).toBe(false);
  });
});
