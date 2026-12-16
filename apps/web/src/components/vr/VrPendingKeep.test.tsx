// VrPendingPanel: the question whether to keep the screenshot, asked before any row with a stored screenshot is rejected, and the keep box
// the confirm step offers for an edited row that is booked.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VrPendingDto } from '../../api.vr.types';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING } from '../../testing/vr';
import { vrViewOf } from '../../testing/vrPending';
import { resetVrTabRoutes, view, vrTabRoutes } from '../../testing/vrPendingStale';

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

const BUY = '2026-12-08:buy';
const PLAIN = VR_PENDING[0]!;
const EDITED: VrPendingDto = { ...VR_PENDING[1]!, id: 32, edited: true, dupPrice: null, dupOf: null };
const GONE_EDITED: VrPendingDto = { ...EDITED, id: 36, hasImage: false };
const GONE: VrPendingDto = { ...PLAIN, id: 37, hasImage: false };
const KEPT: VrPendingDto = { ...PLAIN, id: 38, imageKept: true };

describe('VrPendingPanel keep prompt', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const prompt = () => document.querySelector('[role="dialog"]');
  const promptTitle = () => prompt()?.querySelector('h3')?.textContent ?? null;
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  const mount = async (rows: VrPendingDto[]) => {
    view.body = vrViewOf(rows);
    calls = installFetchStub(vrTabRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1) })));
    await h.flush();
  };

  beforeEach(() => {
    resetVrTabRoutes();
    changed = 0;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  describe('Reject', () => {
    it('on a row with a screenshot asks first, whether or not it was edited, and sends nothing', async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('vrPendingReject-31');
      expect(promptTitle()).toBe('Rejecting this fill');
      expect(calls).toHaveLength(0);
      expect(changed).toBe(0);
    });

    it('"Keep for review" rejects with keepImage', async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('vrPendingReject-31');
      await h.click('Keep for review');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/31/reject', body: { keepImage: true } }]);
      expect(changed).toBe(1);
    });

    it("Don't keep rejects with no keepImage", async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('vrPendingReject-32');
      await h.click(DONT_KEEP);
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/32/reject', body: {} }]);
    });

    it('on a row whose screenshot is gone, or already kept, sends at once with no prompt', async () => {
      await mount([GONE, KEPT]);
      await h.clickId('vrPendingReject-37');
      await h.clickId('vrPendingReject-38');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([
        { method: 'POST', url: '/api/vr/runs/5/pending/37/reject', body: {} },
        { method: 'POST', url: '/api/vr/runs/5/pending/38/reject', body: {} },
      ]);
    });
  });

  describe('while the question is open', () => {
    it('closing it sends nothing and the links work again', async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingReject-32');
      await h.pressEscape();
      expect(prompt()).toBeNull();
      expect(calls).toHaveLength(0);
      await h.clickId('vrPendingEdit-32');
      expect(promptTitle()).toBe('Edit waiting fill');
    });

    it('Edit and another Reject start nothing', async () => {
      await mount([EDITED, PLAIN]);
      await h.clickId('vrPendingReject-31');
      await h.clickId('vrPendingEdit-32');
      await h.clickId('vrPendingReject-32');
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
      expect(promptTitle()).toBe('Rejecting this fill');
      await h.click(DONT_KEEP);
      expect([...calls].map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/31/reject']);
    });
  });

  describe('Confirm checked', () => {
    it('offers a keep box for a ticked edited row with a stored screenshot, and sends its key in keep', async () => {
      await mount([PLAIN, EDITED, GONE_EDITED]);
      await h.clickId('vrReviewConfirm');
      expect(byId(`confirmCheckedKeep-${BUY}#L31`)).toBeNull();
      expect(byId(`confirmCheckedKeep-${BUY}#L36`)).toBeNull();
      await act(async () => btn(`confirmCheckedKeep-${BUY}#L32`).click());
      await h.clickId('confirmCheckedGo');
      await h.settle();
      const sent = calls.find((c) => c.url.endsWith('/pending/confirm-checked'))!;
      expect((sent.body as { groups: { take: unknown; keep: unknown }[] }).groups.map((g) => [g.take, g.keep])).toEqual([[[{ key: 'L31' }, { key: 'L32' }, { key: 'L36' }], ['L32']]]);
    });
  });
});
