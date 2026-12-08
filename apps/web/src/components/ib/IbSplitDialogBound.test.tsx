// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSplitDialog } = await import('./IbSplitDialog');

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

const post = {
  method: 'POST' as const,
  url: '/api/ib/runs/5/splits',
  status: 422,
  json: { error: 'ib-split-before-fills', earliest: '2026-12-03' } as unknown,
};

describe('IbSplitDialog: a split dated before the first fill', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let done = 0;

  beforeEach(async () => {
    done = 0;
    installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const props = { runId: 5, hold: null, today: '2026-12-08', onClose: () => {}, onDone: () => void (done += 1) };
    await act(async () => root.render(d(IbSplitDialog, props)));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the refusal with the date, stays a form and is not done', async () => {
    await h.type('ibSplitNum', '3');
    await h.type('ibSplitDen', '2');
    await h.click('Save');
    const text = document.querySelector('[role="alert"]')!.textContent;
    expect(text).toBe(
      'A split can be dated no earlier than 2026-12-03: the first day a current cycle of a run on this ticker has a fill (a current cycle with no fill yet counts from its start).',
    );
    expect(text).not.toContain('{date}');
    expect(document.querySelector('[role="dialog"] form')).not.toBeNull();
    expect(done).toBe(0);
  });

  it('is worded in Korean with the date', () => {
    expect(lookup('ko', 'ibErr.ib-split-before-fills', { date: '2026-12-03' })).toBe(
      '분할 날짜는 2026-12-03 또는 그 이후여야 합니다. 이 종목 런들의 현재 사이클에 처음 체결이 있었던 날입니다(아직 체결이 없는 현재 사이클은 시작일부터).',
    );
  });
});
