import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { button } from '../../testing/fillDialog';
import { holdNext } from '../../testing/holdFetch';
import { imageFile, pickFiles, stubUploads } from '../../testing/upload';
import type { UploadAnswer } from '../../testing/upload';
import type { UploadCloseOutcome as Outcome } from './UploadDialog';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — see
// components/mr/PendingReview.test.tsx.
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
  dateRead: true,
  status: 'pending',
  needsBucket: true,
  dateAfterToday: false,
  mergeHint: false,
};
const WAITING: UploadAnswer = { json: { events: [{ type: 'outcome', runId: 7, ticker: 'NVDA', outcome: { pending: [SELL_ROW] } }] } };
const DUPLICATE: UploadAnswer = { json: { events: [{ type: 'outcome', runId: 1, ticker: 'NVDA', outcome: 'duplicate' }] } };
const TIMEOUT: UploadAnswer = {
  json: {
    events: [
      {
        type: 'bad-extract',
        reason: 'http',
        detail: 'vision timed out',
        vision: { model: 'm', modelSource: 'settings', baseUrl: 'http://lm/v1', baseUrlSource: 'env', keySource: 'none' },
      },
    ],
  },
};

const has = (testId: string) => document.querySelector(`[data-testid="${testId}"]`) !== null;
const retryButtons = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="uploadRetry"]'));
const sections = () => Array.from(document.querySelectorAll('[data-upload-result]')).map((el) => el.textContent ?? '');
const disabled = (el: Element) => (el as HTMLButtonElement).disabled;

describe('UploadDialog batch control', () => {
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

  async function submit() {
    const btn = elementByTestId('uploadSubmit') as HTMLButtonElement;
    await act(async () => btn.focus());
    await act(async () => btn.click());
  }

  async function startThree(answers: UploadAnswer[]) {
    const held = holdNext('POST', '/api/captures');
    const stub = stubUploads(answers);
    await pickFiles(act, [imageFile('a.png'), imageFile('b.png'), imageFile('c.png')]);
    await submit();
    await flush();
    return { held, sent: stub.sent };
  }

  describe('leaving mid-batch', () => {
    it('the rest is not sent, the file in flight finishes, and the host is told an upload happened', async () => {
      const { held, sent } = await startThree([DUPLICATE, DUPLICATE, DUPLICATE]);
      expect(sent.map((s) => s.name)).toEqual(['a.png']);
      await act(async () => root.render(null));
      expect(closes).toEqual([{ uploaded: true, goToPending: false }]);
      held.release();
      await flush();
      expect(sent.map((s) => s.name)).toEqual(['a.png']);
      expect(closes.length).toBe(1);
    });

    it('leaving while picking, or after the results, does not report', async () => {
      await act(async () => root.render(null));
      expect(closes).toEqual([]);
      await act(async () => {
        root.render(d(UploadDialog, { target: { runId: 7 }, onClose: (o: Outcome) => closes.push(o) }));
      });
      stubUploads([DUPLICATE]);
      await pickFiles(act, [imageFile('a.png')]);
      await submit();
      await flush();
      await act(async () => root.render(null));
      expect(closes).toEqual([]);
    });
  });

  describe('stopping', () => {
    it('Stop, there only while uploading, finishes the file in flight, does not send the rest and lists them as not sent, pressed twice too', async () => {
      expect(has('uploadStop')).toBe(false);
      const { held, sent } = await startThree([DUPLICATE]);
      await act(async () => (elementByTestId('uploadStop') as HTMLButtonElement).click());
      expect(elementByTestId('uploadStop').textContent).toBe('Stopping after this file…');
      await act(async () => (elementByTestId('uploadStop') as HTMLButtonElement).click());
      expect(container.textContent).toContain('not sent');
      held.release();
      await flush();
      expect(has('uploadStop')).toBe(false);
      expect(sent.map((s) => s.name)).toEqual(['a.png']);
      const results = sections();
      expect(results.length).toBe(3);
      expect(results[0]).toContain('Already uploaded, nothing new');
      for (const i of [1, 2]) expect(results[i]).toContain('Not sent — the upload was stopped before this file.');
      expect(has('uploadClose')).toBe(true);
      expect(retryButtons().length).toBe(0);
    });
  });

  describe('retrying one file', () => {
    async function uploadOne(answers: UploadAnswer[]) {
      const stub = stubUploads(answers);
      await pickFiles(act, [imageFile('a.png')]);
      await submit();
      await flush();
      return stub.sent;
    }

    it('a dropped connection can be retried: the file reads "reading…" while Upload more waits, is sent again and its result replaced', async () => {
      const sent = await uploadOne(['network-error', DUPLICATE]);
      expect(sections()[0]).toContain('The connection dropped before the server answered.');
      const held = holdNext('POST', '/api/captures');
      await act(async () => button('Retry').click());
      expect(sections()[0]).toContain('reading…');
      expect(retryButtons().length).toBe(0);
      expect(disabled(elementByTestId('uploadMore'))).toBe(true);
      held.release();
      await flush();
      expect(disabled(elementByTestId('uploadMore'))).toBe(false);
      expect(sent.map((s) => s.name)).toEqual(['a.png', 'a.png']);
      expect(sections().length).toBe(1);
      expect(sections()[0]).toContain('Already uploaded, nothing new');
      expect(sections()[0]).not.toContain('connection dropped');
      expect(retryButtons().length).toBe(0);
    });

    it('a failed retry shows its own error and can be retried again', async () => {
      const sent = await uploadOne(['network-error', 'network-error', DUPLICATE]);
      await act(async () => button('Retry').click());
      await flush();
      expect(retryButtons().length).toBe(1);
      await act(async () => button('Retry').click());
      await flush();
      expect(sent.length).toBe(3);
      expect(sections()[0]).toContain('Already uploaded');
    });

    it.each([
      ['a server error can be retried', { status: 502, json: { error: 'bad-gateway' } }, 'bad-gateway', true],
      ['a vision timeout can be retried', TIMEOUT, 'Vision took too long to answer', true],
      ['a refusal the service gave as a reply has no Retry', { status: 422, json: { error: 'image-too-large' } }, 'larger than 8 MB', false],
    ])('%s', async (_name, answer, shown, retryable) => {
      await uploadOne([answer, DUPLICATE]);
      expect(sections()[0]).toContain(shown);
      expect(retryButtons().length).toBe(retryable ? 1 : 0);
      if (!retryable) return;
      await act(async () => button('Retry').click());
      await flush();
      expect(sections()[0]).toContain('Already uploaded');
    });

    // Two files: the first reaches the answer given, the second's connection drops and is retried with the request held.
    it.each([
      ['while a retry runs beside a file in Pending', WAITING, DUPLICATE, 'uploadGoToPending'],
      ['while a retry runs with nothing in Pending', DUPLICATE, DUPLICATE, 'uploadClose'],
      ['while a retry that fails again runs', DUPLICATE, 'network-error', 'uploadClose'],
    ] as const)('%s Escape, the backdrop, the ✕ and the footer do nothing, and it unlocks when it settles', async (_name, first, retried, footer) => {
      stubUploads([first, 'network-error', retried]);
      await pickFiles(act, [imageFile('a.png'), imageFile('b.png')]);
      await submit();
      await flush();
      const held = holdNext('POST', '/api/captures');
      await act(async () => button('Retry').click());
      await flush();
      const escape = () =>
        act(async () => {
          document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
      await escape();
      await act(async () => (container.querySelector('[role=dialog]') as HTMLElement).click());
      await act(async () => button('✕').click());
      expect(disabled(button('✕'))).toBe(true);
      expect(disabled(elementByTestId(footer))).toBe(true);
      await act(async () => (elementByTestId(footer) as HTMLButtonElement).click());
      expect(closes).toEqual([]);
      held.release();
      await flush();
      expect(disabled(button('✕'))).toBe(false);
      expect(disabled(elementByTestId(footer))).toBe(false);
      await escape();
      expect(closes).toEqual([{ uploaded: true, goToPending: false }]);
      await act(async () => (elementByTestId(footer) as HTMLButtonElement).click());
      expect(closes.length).toBe(2);
    });
  });
});
