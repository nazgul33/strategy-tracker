// IbPendingRows: what the open keep prompt holds (the row as it was when the button was pressed) and what it shuts out while it is open.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPendingDto } from '../../api.ib.pending.types';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_PENDING_BY_LABEL, IB_PENDING_EDITED } from '../../testing/ibPending';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { DONT_KEEP } from '../../testing/keepPrompt';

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
const OTHER = IB_PENDING_BY_LABEL.differs;
const SEEN_EDITED = { label: 'as-expected', kind: 'main', marked: false };
const HELD_CALL = { method: 'POST', url: '/api/ib/runs/5/pending/50/confirm', body: { seen: SEEN_EDITED, keepImage: true } };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 60, resent: false } as unknown };
const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };
const confirmAll = { method: 'POST' as const, url: '/pending/confirm-all', status: 200, json: { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null, resent: false } as unknown };

describe('IbPendingRows keep prompt, the held row and the open prompt', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let busyLog: boolean[];
  let list: { json: IbPendingDto[] };
  let changed = 0;

  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const dialogs = () => document.querySelectorAll('[role="dialog"]');
  const promptTitle = () => dialogs()[0]?.querySelector('h3')?.textContent ?? null;
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

  const view = (refreshKey: number) =>
    d(IbPendingRows, {
      runId: 5,
      costPpm: 700,
      days: [],
      onChanged: () => (changed += 1),
      refreshKey,
      renderDay: () => null,
      onBusyChange: (busy: boolean) => busyLog.push(busy),
    });

  // The page reads the list again: the stub answers `rows` from now on.
  const readAgain = async (rows: IbPendingDto[], refreshKey: number) => {
    list.json = rows;
    await act(async () => root.render(view(refreshKey)));
    await h.flush();
  };

  beforeEach(async () => {
    confirm.status = 201;
    confirm.json = { fillId: 60, resent: false };
    reject.status = 204;
    busyLog = [];
    changed = 0;
    list = { json: [EDITED, OTHER] };
    calls = installFetchStub([
      confirmAll,
      confirm,
      reject,
      {
        url: '/pending',
        get json() {
          return list.json;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(view(0)));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  describe('the row it asked about', () => {
    it('is confirmed with the seen it had when Confirm was pressed, whatever the list says after a re-read', async () => {
      await h.clickId('ibPendingConfirm-50');
      await readAgain([{ ...EDITED, label: 'differs', order: OTHER.order, dupPrice: '600000' }, OTHER], 1);
      expect(byId('ibPendingLabel-50')?.textContent).toBe('differs');
      expect(promptTitle()).toBe('Values were edited');
      await h.click('Keep for review');
      expect([...calls]).toEqual([HELD_CALL]);
    });

    it('is still the row of the request when the re-read no longer lists it; the 409 is worded and the list read again', async () => {
      await h.clickId('ibPendingConfirm-50');
      await readAgain([OTHER], 1);
      expect(byId('ibPendingRow-50')).toBeNull();
      expect(promptTitle()).toBe('Values were edited');
      confirm.status = 409;
      confirm.json = { error: 'ib-not-pending' };
      await h.click('Keep for review');
      expect([...calls]).toEqual([HELD_CALL]);
      expect(byId('ibPendingPanelError')?.textContent).toBe('That screenshot fill was already confirmed or rejected.');
      expect(changed).toBe(1);
    });
  });

  describe('while the prompt is open', () => {
    it('the panel is not busy and no row button is disabled', async () => {
      await h.clickId('ibPendingConfirm-50');
      expect(dialogs()).toHaveLength(1);
      expect(busyLog.at(-1)).toBe(false);
      expect(busyLog).not.toContain(true);
      for (const id of ['ibPendingConfirm-50', 'ibPendingReject-50', 'ibPendingEdit-50', 'ibPendingConfirm-42', 'ibPendingConfirmAll']) {
        expect(btn(id).disabled).toBe(false);
      }
    });

    it('a second click on another row, in the same batch or later, does not replace the question', async () => {
      await act(async () => {
        btn('ibPendingConfirm-50').click();
        btn('ibPendingReject-42').click();
      });
      await h.flush();
      await h.clickId('ibPendingReject-42');
      expect(promptTitle()).toBe('Values were edited');
      expect(calls).toHaveLength(0);
      await h.click('Keep for review');
      expect([...calls]).toEqual([HELD_CALL]);
    });

    it('no action starts under it: another row\'s Confirm, Edit and Confirm all send nothing and open nothing', async () => {
      await h.clickId('ibPendingConfirm-50');
      for (const id of ['ibPendingConfirm-42', 'ibPendingEdit-42', 'ibPendingConfirmAll']) await h.clickId(id);
      expect(calls).toHaveLength(0);
      expect(dialogs()).toHaveLength(1);
      expect(promptTitle()).toBe('Values were edited');
      expect(busyLog).not.toContain(true);
    });

    it('a Confirm that does not ask, clicked in the same batch after one that does, starts nothing: the choice still sends the question\'s request alone', async () => {
      await act(async () => {
        btn('ibPendingConfirm-50').click();
        btn('ibPendingConfirm-42').click();
      });
      await h.flush();
      await h.click('Keep for review');
      expect([...calls]).toEqual([HELD_CALL]);
    });
  });

  it('Confirm all clicked in the same batch after a Confirm that asks starts nothing either', async () => {
    await act(async () => {
      btn('ibPendingConfirm-50').click();
      btn('ibPendingConfirmAll').click();
    });
    await h.flush();
    expect(promptTitle()).toBe('Values were edited');
    await h.click(DONT_KEEP);
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/pending/50/confirm']);
  });

  it('Confirm all opens no dialog and sends no keepImage, with an edited row that has a screenshot in the list', async () => {
    await h.clickId('ibPendingConfirmAll');
    expect(dialogs()).toHaveLength(0);
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/confirm-all', body: {} }]);
  });
});
