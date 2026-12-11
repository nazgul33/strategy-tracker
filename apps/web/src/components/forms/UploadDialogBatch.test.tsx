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

// react-dom/client must load AFTER GlobalRegistrator.register() — see
// PendingTable.test.tsx.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { UploadDialog } = await import('./UploadDialog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const has = (testId: string) => document.querySelector(`[data-testid="${testId}"]`) !== null;
const retryButtons = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="uploadRetry"]'));
const sections = () => Array.from(document.querySelectorAll('[data-upload-result]')).map((el) => el.textContent ?? '');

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
    it('Stop after this file finishes the file in flight, does not send the rest and lists them as not sent', async () => {
      const { held, sent } = await startThree([DUPLICATE]);
      await act(async () => (elementByTestId('uploadStop') as HTMLButtonElement).click());
      expect(elementByTestId('uploadStop').textContent).toBe('Stopping after this file…');
      expect(container.textContent).toContain('not sent');
      held.release();
      await flush();
      expect(sent.map((s) => s.name)).toEqual(['a.png']);
      const results = sections();
      expect(results.length).toBe(3);
      expect(results[0]).toContain('Already uploaded, nothing new');
      for (const i of [1, 2]) expect(results[i]).toContain('Not sent — the upload was stopped before this file.');
      expect(has('uploadClose')).toBe(true);
      expect(retryButtons().length).toBe(0);
    });

    it('the Stop button is there only while uploading', async () => {
      expect(has('uploadStop')).toBe(false);
      const { held } = await startThree([DUPLICATE, DUPLICATE, DUPLICATE]);
      expect(has('uploadStop')).toBe(true);
      held.release();
      await flush();
      expect(has('uploadStop')).toBe(false);
    });

    it('Stop pressed twice changes nothing', async () => {
      const { held, sent } = await startThree([DUPLICATE]);
      for (let i = 0; i < 2; i += 1) await act(async () => (elementByTestId('uploadStop') as HTMLButtonElement).click());
      held.release();
      await flush();
      expect(sent.length).toBe(1);
      expect(sections().length).toBe(3);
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

    it('a dropped connection can be retried: the file is sent again and its result replaced', async () => {
      const sent = await uploadOne(['network-error', DUPLICATE]);
      expect(sections()[0]).toContain('The connection dropped before the server answered.');
      await act(async () => button('Retry').click());
      await flush();
      expect(sent.map((s) => s.name)).toEqual(['a.png', 'a.png']);
      expect(sections().length).toBe(1);
      expect(sections()[0]).toContain('Already uploaded, nothing new');
      expect(sections()[0]).not.toContain('connection dropped');
      expect(retryButtons().length).toBe(0);
    });

    it('while the retry is in flight the file reads "reading…" and Upload more waits', async () => {
      await uploadOne(['network-error', DUPLICATE]);
      const held = holdNext('POST', '/api/captures');
      await act(async () => button('Retry').click());
      expect(sections()[0]).toContain('reading…');
      expect(retryButtons().length).toBe(0);
      expect((elementByTestId('uploadMore') as HTMLButtonElement).disabled).toBe(true);
      held.release();
      await flush();
      expect((elementByTestId('uploadMore') as HTMLButtonElement).disabled).toBe(false);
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

    it('a server error can be retried', async () => {
      await uploadOne([{ status: 502, json: { error: 'bad-gateway' } }, DUPLICATE]);
      expect(retryButtons().length).toBe(1);
      await act(async () => button('Retry').click());
      await flush();
      expect(sections()[0]).toContain('Already uploaded');
    });

    it('a vision timeout can be retried', async () => {
      await uploadOne([TIMEOUT]);
      expect(sections()[0]).toContain('Vision took too long to answer');
      expect(retryButtons().length).toBe(1);
    });

    it('a refusal the service gave as a reply has no Retry', async () => {
      await uploadOne([{ status: 422, json: { error: 'image-too-large' } }]);
      expect(sections()[0]).toContain('larger than 8 MB');
      expect(retryButtons().length).toBe(0);
    });

    it('a file that was read has no Retry', async () => {
      await uploadOne([DUPLICATE]);
      expect(retryButtons().length).toBe(0);
    });
  });
});
