// VrPendingPanel: the prompt that asks whether to keep the screenshot, before an edited row is confirmed or any row with a screenshot is rejected;
// Confirm all never asks. react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VrPendingDto } from '../../api.vr.types';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING } from '../../testing/vr';
import { confirm, confirmAll, previewAll, reject } from '../../testing/vrPendingStale';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPanel } = await import('./VrPendingPanel');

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

const PLAIN = VR_PENDING[0]!;
const EDITED: VrPendingDto = { ...VR_PENDING[1]!, id: 32, edited: true, dupPrice: null, dupOf: null };
const GONE_EDITED: VrPendingDto = { ...EDITED, id: 36, hasImage: false };
const GONE: VrPendingDto = { ...PLAIN, id: 37, hasImage: false };
const KEPT_EDITED: VrPendingDto = { ...EDITED, id: 38, imageKept: true };

describe('VrPendingPanel keep prompt', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const prompt = () => document.querySelector('[role="dialog"]');
  const promptTitle = () => prompt()?.querySelector('h3')?.textContent ?? null;
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;

  const mount = async (rows: VrPendingDto[]) => {
    calls = installFetchStub([previewAll, confirmAll, confirm, reject, { url: '/pending', json: rows }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1) })));
    await h.flush();
  };

  beforeEach(() => {
    confirm.status = 201;
    reject.status = 204;
    changed = 0;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  describe('Confirm', () => {
    it('on an edited row with a screenshot asks first and sends nothing', async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingConfirm-32');
      expect(promptTitle()).toBe('Values were edited');
      expect(calls).toHaveLength(0);
      expect(changed).toBe(0);
    });

    it('"Keep for review" confirms with keepImage and what the owner saw of the mark', async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingConfirm-32');
      await h.click('Keep for review');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/32/confirm', body: { seen: { marked: false }, keepImage: true } }]);
      expect(changed).toBe(1);
    });

    it("Don't keep confirms without keepImage", async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingConfirm-32');
      await h.click(DONT_KEEP);
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/32/confirm', body: { seen: { marked: false } } }]);
    });

    it('on a row that was not edited sends at once, with no prompt', async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingConfirm-31');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/31/confirm', body: { seen: { marked: false } } }]);
    });

    it('on an edited row whose screenshot is gone, or already kept, sends at once with no keepImage', async () => {
      await mount([GONE_EDITED, KEPT_EDITED]);
      await h.clickId('vrPendingConfirm-36');
      await h.clickId('vrPendingConfirm-38');
      expect(prompt()).toBeNull();
      expect([...calls].map((c) => [c.url, c.body])).toEqual([
        ['/api/vr/runs/5/pending/36/confirm', { seen: { marked: false } }],
        ['/api/vr/runs/5/pending/38/confirm', { seen: { marked: false } }],
      ]);
    });
  });

  describe('Reject', () => {
    it('on a row with a screenshot asks first, whether or not it was edited, and sends nothing', async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('vrPendingReject-31');
      expect(promptTitle()).toBe('Rejecting this fill');
      expect(calls).toHaveLength(0);
    });

    it('"Keep for review" rejects with keepImage', async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('vrPendingReject-31');
      await h.click('Keep for review');
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/31/reject', body: { keepImage: true } }]);
      expect(changed).toBe(1);
    });

    it("Don't keep rejects with no keepImage", async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('vrPendingReject-32');
      await h.click(DONT_KEEP);
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/32/reject', body: {} }]);
    });

    it('on a row whose screenshot is gone sends at once, with no prompt', async () => {
      await mount([GONE, EDITED]);
      await h.clickId('vrPendingReject-37');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/37/reject', body: {} }]);
    });
  });

  describe('while the question is open', () => {
    it('closing it sends nothing and the buttons work again', async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingConfirm-32');
      await h.pressEscape();
      expect(prompt()).toBeNull();
      expect(calls).toHaveLength(0);
      for (const id of ['vrPendingConfirm-32', 'vrPendingReject-32', 'vrPendingEdit-32', 'vrPendingConfirmAll']) expect(btn(id).disabled).toBe(false);
    });

    it('Edit and Confirm all start nothing', async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingReject-31');
      await h.clickId('vrPendingEdit-32');
      await h.clickId('vrPendingConfirmAll');
      expect(h.dialogOpen()).toBe(true);
      expect(promptTitle()).toBe('Rejecting this fill');
      expect(calls).toHaveLength(0);
    });
  });

  it('Confirm all opens no keep question and sends no keepImage, with an edited row that has a screenshot in the list', async () => {
    await mount([EDITED, PLAIN]);
    await h.confirmAll();
    expect(promptTitle()).not.toBe('Values were edited');
    const sent = [...calls].filter((c) => c.method === 'POST');
    expect(sent.map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/confirm-all']);
    expect(JSON.stringify(sent[0]!.body)).not.toContain('keepImage');
  });
});
