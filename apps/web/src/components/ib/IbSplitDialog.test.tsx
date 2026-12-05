// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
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

const NOT_APPLIED =
  "The split is recorded. This run's earlier answer for that day stands; take it back on the Corrections tab to apply the ratio.";
const post = { method: 'POST' as const, url: '/api/ib/runs/5/splits', status: 201, json: { id: 9, applied: true } as unknown };

describe('IbSplitDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let done = 0;
  let closed = 0;

  const dialog = () => document.querySelector('[role="dialog"]')!;
  const bodyButtons = () => [...dialog().querySelectorAll('[data-modal-body] button')].map((b) => b.textContent);
  const save = async () => {
    await h.type('ibSplitNum', '2');
    await h.type('ibSplitDen', '1');
    await h.click('Save');
  };

  beforeEach(async () => {
    post.status = 201;
    post.json = { id: 9, applied: true };
    done = 0;
    closed = 0;
    calls = installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const props = { runId: 5, hold: null, today: '2026-12-08', onClose: () => (closed += 1), onDone: () => (done += 1) };
    await act(async () => root.render(d(IbSplitDialog, props)));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a split that was applied is done as soon as it is saved', async () => {
    await save();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/splits', body: { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 } }]);
    expect([done, closed]).toEqual([1, 0]);
    expect(document.querySelector('[data-testid="ibSplitNotApplied"]')).toBeNull();
  });

  it('a split the run\'s earlier answer keeps from applying stays open with a note and one Close button', async () => {
    post.json = { id: 4, applied: false };
    await save();
    expect([done, closed]).toEqual([0, 0]);
    expect(document.querySelector('[data-testid="ibSplitNotApplied"]')!.textContent).toBe(NOT_APPLIED);
    expect(bodyButtons()).toEqual(['Close']);
    expect(dialog().querySelector('form')).toBeNull();
    expect(dialog().querySelectorAll('input')).toHaveLength(0);
    await h.click('Close');
    expect([done, closed]).toEqual([1, 0]);
    expect(calls).toHaveLength(1);
  });

  it('the note is in the Korean catalog too, and the dialog\'s own close also counts as done', async () => {
    expect(lookup('ko', 'ib.split.notApplied')).toBe(
      '분할을 기록했습니다. 이 런은 그날의 기존 답을 유지합니다. 비율을 적용하려면 보정 탭에서 답을 취소하세요.',
    );
    post.json = { id: 4, applied: false };
    await save();
    await h.pressEscape();
    expect([done, closed]).toEqual([0, 0]);
    const chrome = [...dialog().querySelectorAll('button')].find((b) => !b.closest('[data-modal-body]'))!;
    await act(async () => chrome.click());
    await h.flush();
    expect([done, closed]).toEqual([1, 0]);
  });

  it.each([
    [
      'ib-split-not-trading-day',
      'A split takes effect on a trading day. Give the first trading day on the new share count.',
      '분할은 거래일에 적용됩니다. 새 수량이 적용되는 첫 거래일을 입력하세요.',
    ],
    [
      'ib-split-breaks-run',
      'With this split, the books of run #7 would be wrong.',
      '이 분할을 넣으면 런 #7의 장부가 맞지 않게 됩니다.',
    ],
  ])('words the refusal %s', async (code, en, ko) => {
    post.status = 422;
    post.json = code === 'ib-split-breaks-run' ? { error: code, runs: [7] } : { error: code };
    await save();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(en);
    expect(lookup('ko', `ibErr.${code}`, { runs: '#7' })).toBe(ko);
    expect([done, closed]).toEqual([0, 0]);
  });

  it('a refused entry shows its reason and stays a form', async () => {
    post.status = 422;
    post.json = { error: 'ib-split-recorded' };
    await save();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(lookup('en', 'ibErr.ib-split-recorded'));
    expect(dialog().querySelector('form')).not.toBeNull();
    expect([done, closed]).toEqual([0, 0]);
  });
});
