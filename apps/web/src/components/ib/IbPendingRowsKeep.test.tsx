// IbPendingRows: the prompt that asks whether to keep the screenshot, before an edited row is confirmed or any row is rejected.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPendingDto } from '../../api.ib.pending.types';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_PENDING_BY_LABEL, IB_PENDING_EDITED } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRows } = await import('./IbPendingRows');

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

const EDITED = IB_PENDING_EDITED;
const PLAIN = IB_PENDING_BY_LABEL['as-expected'];
const OTHER = IB_PENDING_BY_LABEL.differs;
const GONE: IbPendingDto = { ...EDITED, id: 51, hasImage: false };
const SEEN_EDITED = { label: 'as-expected', kind: 'main', marked: false };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 60, resent: false } as unknown };
const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };

describe('IbPendingRows keep prompt', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let busyLog: boolean[];
  let changed = 0;

  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const prompt = () => document.querySelector('[role="dialog"]');
  const promptTitle = () => prompt()?.querySelector('h3')?.textContent ?? null;
  const body = (i: number) => calls[i]!.body;

  const mount = async (rows: IbPendingDto[]) => {
    calls = installFetchStub([confirm, reject, { url: '/pending', json: rows }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        d(IbPendingRows, {
          runId: 5,
          costPpm: 700,
          days: [],
          onChanged: () => (changed += 1),
          refreshKey: 0,
          renderDay: () => null,
          onBusyChange: (busy: boolean) => busyLog.push(busy),
        }),
      ),
    );
    await h.flush();
  };

  beforeEach(() => {
    confirm.status = 201;
    confirm.json = { fillId: 60, resent: false };
    reject.status = 204;
    reject.json = undefined;
    busyLog = [];
    changed = 0;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  describe('Confirm', () => {
    it('on an edited row with a screenshot asks first and sends nothing', async () => {
      await mount([EDITED, OTHER]);
      await h.clickId('ibPendingConfirm-50');
      expect(promptTitle()).toBe('Values were edited');
      expect(calls).toHaveLength(0);
      expect(changed).toBe(0);
    });

    it('"Keep for review" confirms with keepImage and the seen of the row', async () => {
      await mount([EDITED, OTHER]);
      await h.clickId('ibPendingConfirm-50');
      await h.click('Keep for review');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([
        { method: 'POST', url: '/api/ib/runs/5/pending/50/confirm', body: { seen: SEEN_EDITED, keepImage: true } },
      ]);
      expect(changed).toBe(1);
    });

    it('"Discard" confirms without keepImage', async () => {
      await mount([EDITED, OTHER]);
      await h.clickId('ibPendingConfirm-50');
      await h.click('Discard');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/50/confirm', body: { seen: SEEN_EDITED } }]);
      expect(changed).toBe(1);
    });

    it('on a row that was not edited sends at once, with no prompt', async () => {
      await mount([PLAIN, OTHER]);
      await h.clickId('ibPendingConfirm-41');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([
        { method: 'POST', url: '/api/ib/runs/5/pending/41/confirm', body: { seen: { label: 'as-expected', kind: 'main', marked: false } } },
      ]);
    });

    it('on an edited row whose screenshot is gone sends at once, with no prompt and no keepImage', async () => {
      await mount([GONE, OTHER]);
      await h.clickId('ibPendingConfirm-51');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/51/confirm', body: { seen: SEEN_EDITED } }]);
    });
  });

  describe('Reject', () => {
    it('on a row with a screenshot asks first, whether or not it was edited, and sends nothing', async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('ibPendingReject-41');
      expect(promptTitle()).toBe('Rejecting this fill');
      expect(calls).toHaveLength(0);
    });

    it('"Keep for review" rejects with keepImage', async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('ibPendingReject-41');
      await h.click('Keep for review');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/41/reject', body: { keepImage: true } }]);
      expect(changed).toBe(1);
    });

    it('"Discard" rejects with no body', async () => {
      await mount([PLAIN, EDITED]);
      await h.clickId('ibPendingReject-50');
      expect(promptTitle()).toBe('Rejecting this fill');
      await h.click('Discard');
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/50/reject', body: {} }]);
      expect(changed).toBe(1);
    });

    it('on a row whose screenshot is gone sends at once, with no prompt', async () => {
      await mount([GONE, OTHER]);
      await h.clickId('ibPendingReject-51');
      expect(prompt()).toBeNull();
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/51/reject', body: {} }]);
    });
  });

  describe('closing the prompt without a choice', () => {
    it.each(['the close button', 'Escape'])('%s sends nothing, and the row\'s buttons work again', async (how) => {
      await mount([EDITED, OTHER]);
      await h.clickId('ibPendingConfirm-50');
      expect(prompt()).not.toBeNull();
      if (how === 'Escape') await h.pressEscape();
      else await act(async () => (document.querySelector('[role="dialog"] button[aria-label="Cancel"]') as HTMLButtonElement).click());
      await h.flush();
      expect(prompt()).toBeNull();
      expect(calls).toHaveLength(0);
      expect(changed).toBe(0);
      for (const id of ['ibPendingConfirm-50', 'ibPendingReject-50', 'ibPendingEdit-50', 'ibPendingConfirmAll']) expect(btn(id).disabled).toBe(false);

      await h.clickId('ibPendingConfirm-50');
      expect(promptTitle()).toBe('Values were edited');
      await h.click('Discard');
      expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/50/confirm', body: { seen: SEEN_EDITED } }]);
      expect(changed).toBe(1);
    });

    it('a dismissed Reject prompt sends nothing either', async () => {
      await mount([EDITED, OTHER]);
      await h.clickId('ibPendingReject-42');
      await h.pressEscape();
      expect(prompt()).toBeNull();
      expect(calls).toHaveLength(0);
      expect(btn('ibPendingReject-42').disabled).toBe(false);
    });
  });

  describe('while the prompt is open', () => {
    it('the panel is not busy and no row button is disabled', async () => {
      await mount([EDITED, OTHER]);
      await h.clickId('ibPendingConfirm-50');
      expect(prompt()).not.toBeNull();
      expect(busyLog.at(-1)).toBe(false);
      expect(busyLog).not.toContain(true);
      for (const id of ['ibPendingConfirm-50', 'ibPendingReject-50', 'ibPendingEdit-50', 'ibPendingConfirm-42', 'ibPendingConfirmAll']) {
        expect(btn(id).disabled).toBe(false);
      }
    });

    it('a second click on another row does not replace the question', async () => {
      await mount([EDITED, OTHER]);
      await act(async () => {
        btn('ibPendingConfirm-50').click();
        btn('ibPendingReject-42').click();
      });
      await h.flush();
      expect(promptTitle()).toBe('Values were edited');
      await h.click('Keep for review');
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe('/api/ib/runs/5/pending/50/confirm');
      expect(body(0)).toEqual({ seen: SEEN_EDITED, keepImage: true });
    });

    it('a click on another row after the prompt has drawn changes nothing either', async () => {
      await mount([EDITED, OTHER]);
      await h.clickId('ibPendingConfirm-50');
      await h.clickId('ibPendingReject-42');
      expect(promptTitle()).toBe('Values were edited');
      expect(calls).toHaveLength(0);
    });
  });

  it('once a choice is made the existing busy rules apply: the panel is busy until the answer and the list are back', async () => {
    await mount([EDITED, OTHER]);
    await h.clickId('ibPendingConfirm-50');
    const hold = holdNext('POST', '/confirm');
    await h.click('Keep for review');
    expect(busyLog.at(-1)).toBe(true);
    expect(prompt()).toBeNull();
    for (const id of ['ibPendingConfirm-50', 'ibPendingReject-42', 'ibPendingConfirmAll']) expect(btn(id).disabled).toBe(true);
    await act(async () => hold.release());
    await h.flush();
    expect(busyLog.at(-1)).toBe(false);
    expect(btn('ibPendingConfirm-50').disabled).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('a refusal after "Keep for review" is worded under the row as for any confirm, and the row waits', async () => {
    confirm.status = 422;
    confirm.json = { error: 'ib-settle-first' };
    await mount([EDITED, OTHER]);
    await h.clickId('ibPendingConfirm-50');
    await h.click('Keep for review');
    expect(document.querySelector('[data-testid="ibPendingError-50"]')).not.toBeNull();
    expect(btn('ibPendingConfirm-50').disabled).toBe(false);
    expect(changed).toBe(0);
  });

  it('confirms the row as it was when Confirm was pressed, even if the list was read again meanwhile', async () => {
    await mount([EDITED, OTHER]);
    await h.clickId('ibPendingConfirm-50');
    await act(async () =>
      root.render(
        d(IbPendingRows, {
          runId: 5,
          costPpm: 700,
          days: [],
          onChanged: () => (changed += 1),
          refreshKey: 1,
          renderDay: () => null,
          onBusyChange: (busy: boolean) => busyLog.push(busy),
        }),
      ),
    );
    await h.flush();
    expect(prompt()).not.toBeNull();
    await h.click('Keep for review');
    expect([...calls]).toEqual([
      { method: 'POST', url: '/api/ib/runs/5/pending/50/confirm', body: { seen: SEEN_EDITED, keepImage: true } },
    ]);
  });
});
