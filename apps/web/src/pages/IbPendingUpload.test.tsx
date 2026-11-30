// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunSummaryDto } from '../api.ib.types';
import { elementByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_SUMMARY, IB_SUMMARY_REVERSE } from '../testing/ib';
import { NO_LABELS } from '../testing/ibPending';
import { imageFile, pickFiles, stubUploads } from '../testing/upload';
import type { UploadAnswer } from '../testing/upload';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPage } = await import('./IbPending');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const list = { url: '/api/ib/runs', json: [] as unknown, gets: 0 };

const WAITING: UploadAnswer = {
  json: { events: [{ type: 'ib-outcome', runId: 6, ticker: 'TQQQ', outcome: { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: { ...NO_LABELS, differs: 2 } } }] },
};
const DUPLICATE: UploadAnswer = { json: { events: [{ type: 'ib-outcome', runId: 6, ticker: 'TQQQ', outcome: 'duplicate' }] } };

describe('IbPendingPage upload button', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const run = (over: Partial<IbRunSummaryDto>): IbRunSummaryDto => ({ ...IB_SUMMARY_REVERSE, ...over });
  const sectionIds = () => [...container.querySelectorAll('[data-testid^="ibPendingRun-"]')].map((s) => s.getAttribute('data-testid'));
  const click = async (testId: string) => {
    await act(async () => (elementByTestId(testId) as HTMLButtonElement).click());
    await flush();
  };
  const upload = async () => {
    await click('uploadScreenshot');
    await pickFiles(act, [imageFile('ib-1.png')]);
    await click('uploadSubmit');
  };

  beforeEach(() => {
    list.gets = 0;
    list.json = [IB_SUMMARY, run({})];
    installFetchStub([
      {
        url: list.url,
        get json() {
          list.gets += 1;
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async () => {
    await act(async () => root.render(d(IbPendingPage)));
    await flush();
  };

  it('shows Upload screenshot, and the upload sends strategy ib and no run id', async () => {
    const { sent } = stubUploads([WAITING]);
    await render();
    expect(elementByTestId('uploadScreenshot').textContent).toBe('Upload screenshot');
    await upload();
    expect(sent).toEqual([{ name: 'ib-1.png', runId: null, strategy: 'ib' }]);
    expect(document.querySelector('[data-upload-result] a')?.getAttribute('href')).toBe('#/ib/6?tab=pending');
  });

  it('Go to pending re-reads the run list, which then shows the run that has waiting rows', async () => {
    stubUploads([WAITING]);
    await render();
    expect(sectionIds()).toEqual([]);
    await upload();

    list.json = [IB_SUMMARY, run({ waitingCount: 2 })];
    const before = list.gets;
    await click('uploadGoToPending');
    expect(list.gets).toBe(before + 1);
    expect(sectionIds()).toEqual(['ibPendingRun-6']);
    expect(document.querySelector('[data-testid="uploadSubmit"]')).toBeNull();
  });

  it('a plain close after an upload re-reads the run list; a close without one does not', async () => {
    stubUploads([DUPLICATE]);
    await render();
    await click('uploadScreenshot');
    const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    await act(async () => cancel.click());
    await flush();
    expect(list.gets).toBe(1);

    await upload();
    await click('uploadClose');
    expect(list.gets).toBe(2);
  });
});
