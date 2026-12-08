// An owner's split on a day the run answered already: the 409 `ib-split-answer-exists` names the answer, and Replace repeats the entry.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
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

const ANSWER = { id: 4, kind: 'none', effectiveOn: '2026-12-08', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null };
const EXISTS = { error: 'ib-split-answer-exists', answer: ANSWER };
const ENTRY = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1 };
const post = { method: 'POST' as const, url: '/api/ib/runs/5/splits', status: 409, json: EXISTS as unknown };

describe('IbSplitDialog: replacing an earlier answer', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let done = 0;
  let closed = 0;

  const dialog = () => document.querySelector('[role="dialog"]')!;
  const step = () => document.querySelector('[data-testid="ibSplitReplace"]');
  const save = async () => {
    await h.type('ibSplitNum', '2');
    await h.type('ibSplitDen', '1');
    await h.click('Save');
  };

  beforeEach(async () => {
    post.status = 409;
    post.json = EXISTS;
    done = 0;
    closed = 0;
    calls = installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const props = { runId: 5, hold: null, today: '2026-12-08', onClose: () => void (closed += 1), onDone: () => void (done += 1) };
    await act(async () => root.render(d(IbSplitDialog, props)));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a 409 ib-split-answer-exists shows the replace step naming the answer; Replace posts replaceAnswer; Cancel writes nothing', async () => {
    await save();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/splits', body: ENTRY }]);
    expect(dialog().textContent).toContain('Replace your earlier answer?');
    expect(step()!.textContent).toBe('This run already answered 2026-12-08: no split. Book this split in its place?');
    expect([...dialog().querySelectorAll('[data-modal-body] button')].map((b) => b.textContent)).toEqual(['Cancel', 'Replace']);
    expect([done, closed]).toEqual([0, 0]);

    // Cancel goes back to the form with what was typed, and writes nothing.
    await h.click('Cancel');
    expect(calls).toHaveLength(1);
    expect(step()).toBeNull();
    expect(h.value('ibSplitNum')).toBe('2');
    expect([done, closed]).toEqual([0, 0]);

    await h.click('Save');
    expect(calls).toHaveLength(2);
    post.status = 201;
    post.json = { id: 11, applied: true, replaced: 4 };
    await h.click('Replace');
    expect(calls).toHaveLength(3);
    expect(calls[2]).toEqual({ method: 'POST', url: '/api/ib/runs/5/splits', body: { ...ENTRY, replaceAnswer: 4 } });
    expect([done, closed]).toEqual([1, 0]);
  });

  it('words a fix of shares and a split as the answer', async () => {
    post.json = { error: 'ib-split-answer-exists', answer: { ...ANSWER, kind: 'manual', shares: 16, avgPrice: '304300' } };
    await save();
    expect(step()!.textContent).toBe('This run already answered 2026-12-08: 16 shares at $30.43. Book this split in its place?');
    await h.click('Cancel');
    post.json = { error: 'ib-split-answer-exists', answer: { ...ANSWER, kind: 'split', ratioNum: 3, ratioDen: 2 } };
    await h.click('Save');
    expect(step()!.textContent).toBe('This run already answered 2026-12-08: a 3-for-2 split. Book this split in its place?');
  });

  it('a replacement that ends the cycle asks first and repeats with acceptCycleEnd and replaceAnswer', async () => {
    await save();
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    await h.click('Replace');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toEqual({ ...ENTRY, replaceAnswer: 4 });
    expect(document.querySelector('[data-testid="ibCycleEnd"]')!.textContent).toContain(CYCLE_END_TEXT.body);
    post.status = 201;
    post.json = { id: 11, applied: true, replaced: 4 };
    await h.click('Accept');
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).toEqual({ ...ENTRY, replaceAnswer: 4, acceptCycleEnd: CYCLE_ENDS_BODY.token });
    expect([done, closed]).toEqual([1, 0]);
  });

  it('a refused replacement stays in the step with its reason; a changed answer is shown again', async () => {
    await save();
    post.status = 422;
    post.json = { error: 'ib-cycle-closed' };
    await h.click('Replace');
    expect(step()).not.toBeNull();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(lookup('en', 'ibErr.ib-cycle-closed'));
    post.status = 409;
    post.json = { error: 'ib-split-answer-exists', answer: { ...ANSWER, id: 6, kind: 'split', ratioNum: 3, ratioDen: 2 } };
    await h.click('Replace');
    expect(step()!.textContent).toContain('a 3-for-2 split');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    post.status = 201;
    post.json = { id: 12, applied: true, replaced: 6 };
    await h.click('Replace');
    expect(calls.at(-1)!.body).toEqual({ ...ENTRY, replaceAnswer: 6 });
    expect([done, closed]).toEqual([1, 0]);
  });

  it('the replace texts are in the Korean catalog too', () => {
    expect(lookup('ko', 'ib.split.replaceTitle')).toBe('이전 답을 바꿀까요?');
    expect(lookup('ko', 'ib.split.replace')).toBe('바꾸기');
    expect(lookup('ko', 'ib.split.replaceText', { date: '2026-12-08', answer: '분할 아님' })).toBe('이 런은 2026-12-08에 이미 답했습니다: 분할 아님. 대신 이 분할을 기록할까요?');
    expect(lookup('ko', 'ib.split.answerNone')).toBe('분할 아님');
    expect(lookup('ko', 'ib.split.answerManual', { shares: 16, price: '$30.43' })).toBe('16주, 평단가 $30.43');
    expect(lookup('ko', 'ib.split.answerSplit', { num: 3, den: 2 })).toBe('3대 2 분할');
  });
});
