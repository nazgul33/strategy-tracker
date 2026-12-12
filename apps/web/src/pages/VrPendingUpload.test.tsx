// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { imageFile, pickFiles, stubUploads } from '../testing/upload';
import type { UploadAnswer } from '../testing/upload';
import { VR_PENDING } from '../testing/vr';
import { confirmAll, list, pending5, pending6, resetVrPendingRoutes, run5, run6, vrPendingRoutes } from '../testing/vrPending';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPage } = await import('./VrPending');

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

describe('VrPendingPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async () => {
    await act(async () => root.render(d(VrPendingPage)));
    await flush();
  };
  const section = (id: number) => container.querySelector(`section[data-testid="vrPendingRun-${id}"]`);
  const sectionIds = () => [...container.querySelectorAll('section[data-testid^="vrPendingRun-"]')].map((s) => s.getAttribute('data-testid'));

  beforeEach(() => {
    resetVrPendingRoutes();
    installFetchStub(vrPendingRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  describe('upload button', () => {
    const WAITING: UploadAnswer = {
      json: { events: [{ type: 'vr-outcome', runId: 6, ticker: 'SOXL', outcome: { waiting: 2, dropped: 0, possibleDuplicates: 0 } }] },
    };
    const DUPLICATE: UploadAnswer = { json: { events: [{ type: 'vr-outcome', runId: 6, ticker: 'SOXL', outcome: 'duplicate' }] } };

    const click = async (testId: string) => {
      await act(async () => (elementByTestId(testId) as HTMLButtonElement).click());
      await flush();
    };
    const upload = async () => {
      await click('uploadScreenshot');
      await pickFiles(act, [imageFile('vr-1.png')]);
      await click('uploadSubmit');
    };

    beforeEach(() => {
      list.body = [{ ...run5, pendingCount: 0 }, run6];
      pending6.body = VR_PENDING.slice(0, 2);
    });

    it('the VR Pending upload sends strategy vr, and Go to pending shows the run that now has waiting fills', async () => {
      const { sent } = stubUploads([WAITING]);
      await render();
      expect(elementByTestId('uploadScreenshot').textContent).toBe('Upload screenshot');
      expect(sectionIds()).toEqual([]);

      await upload();
      expect(sent).toEqual([{ name: 'vr-1.png', runId: null, strategy: 'vr' }]);
      expect(container.querySelector('[data-upload-result] a')?.getAttribute('href')).toBe('#/vr/6?tab=pending');

      list.body = [{ ...run5, pendingCount: 0 }, { ...run6, pendingCount: 2 }];
      await click('uploadGoToPending');
      expect(sectionIds()).toEqual(['vrPendingRun-6']);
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

    describe('a section already shown', () => {
      const WAITING_5: UploadAnswer = {
        json: { events: [{ type: 'vr-outcome', runId: 5, ticker: 'TQQQ', outcome: { waiting: 1, dropped: 0, possibleDuplicates: 0 } }] },
      };
      // A close button (not Go to pending) shows when the answers leave nothing to look at on the page.
      const DUPLICATE_5: UploadAnswer = { json: { events: [{ type: 'vr-outcome', runId: 5, ticker: 'TQQQ', outcome: 'duplicate' }] } };
      const rowCount = () => section(5)!.querySelectorAll('tbody tr').length;

      beforeEach(() => {
        list.body = [run5, run6];
      });

      it('shows the third row after an upload and Go to pending', async () => {
        stubUploads([WAITING_5]);
        await render();
        expect(rowCount()).toBe(2);
        await upload();

        pending5.body = VR_PENDING.slice(0, 3);
        list.body = [{ ...run5, pendingCount: 3 }, run6];
        const before = pending5.gets;
        await click('uploadGoToPending');
        expect(pending5.gets).toBe(before + 1);
        expect(rowCount()).toBe(3);
      });

      it('shows the third row after an upload and a plain close', async () => {
        stubUploads([DUPLICATE_5]);
        await render();
        await upload();

        pending5.body = VR_PENDING.slice(0, 3);
        list.body = [{ ...run5, pendingCount: 3 }, run6];
        await click('uploadClose');
        expect(rowCount()).toBe(3);
      });

      it('a section that stayed after its last decision shows the new rows after an upload', async () => {
        pending5.body = [VR_PENDING[0]];
        list.body = [{ ...run5, pendingCount: 1 }, run6];
        stubUploads([DUPLICATE_5]);
        await render();

        pending5.body = [];
        list.body = [{ ...run5, pendingCount: 0 }, run6];
        await click('vrPendingConfirm-31');
        expect(section(5)!.textContent).toContain('No screenshot fills are waiting.');

        await upload();
        pending5.body = VR_PENDING.slice(0, 2);
        list.body = [{ ...run5, pendingCount: 2 }, run6];
        await click('uploadClose');
        expect(section(5)!.textContent).not.toContain('No screenshot fills are waiting.');
        expect(rowCount()).toBe(2);
      });

      it('a Confirm all summary on screen survives the refresh after an upload', async () => {
        const result = { confirmed: 2, replaced: 0, skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0 };
        confirmAll.json = result;
        stubUploads([DUPLICATE_5]);
        await render();
        pending5.body = [];
        list.body = [{ ...run5, pendingCount: 0 }, run6];
        await click('vrPendingConfirmAll');
        await click('vrConfirmAllConfirm');
        expect(elementByTestId('vrConfirmAllBooked').textContent).toBe('Booked: 2.');

        await upload();
        pending5.body = [VR_PENDING[2]];
        list.body = [{ ...run5, pendingCount: 1 }, run6];
        await click('uploadClose');
        expect(rowCount()).toBe(1);
        expect(elementByTestId('vrConfirmAllBooked').textContent).toBe('Booked: 2.');
      });

      it('cancelling the popup without an upload re-reads nothing', async () => {
        stubUploads([]);
        await render();
        const lists = list.gets;
        const rows = pending5.gets;
        await click('uploadScreenshot');
        const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
        await act(async () => cancel.click());
        await flush();
        expect(list.gets).toBe(lists);
        expect(pending5.gets).toBe(rows);
      });
    });
  });
});
