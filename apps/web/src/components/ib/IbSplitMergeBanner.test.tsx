// The split the owner entered and the provider's a few days later: the same split (merge) or two splits (apart).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSplitBlockDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSplitMergeBanner } = await import('./IbSplitMergeBanner');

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

const MERGE: IbSplitBlockDto = { kind: 'merge', ownerOn: '2026-12-08', providerOn: '2026-12-10', ratioNum: 2, ratioDen: 1 };
const URL = '/api/ib/runs/5/splits/2026-12-08/merge';
const TEXT =
  'You entered a 2-for-1 split for 2026-12-08, and the price provider reports a 2-for-1 split on 2026-12-10. Both count now, so no orders go out until you decide.';

describe('IbSplitMergeBanner', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  const post = { method: 'POST' as const, url: URL, status: 204, json: {} as unknown };

  const banner = () => document.querySelector('[data-testid="ibSplitMergeBanner"]');
  const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;
  const mount = async (block: IbSplitBlockDto | null) => {
    await act(async () => root.render(d(IbSplitMergeBanner, { runId: 5, block, onChanged: async () => void (changed += 1) })));
    await h.flush();
  };

  beforeEach(() => {
    post.status = 204;
    post.json = {};
    changed = 0;
    calls = installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows nothing without a merge block, and nothing for another kind of block', async () => {
    await mount(null);
    expect(container.textContent).toBe('');
    await mount({ kind: 'jump', ratioNum: 2, ratioDen: 1, lastClose: '300000', price: '150000' });
    expect(container.textContent).toBe('');
  });

  it('words the question and offers the two answers', async () => {
    await mount(MERGE);
    expect(banner()!.querySelector('h2')!.textContent).toBe('The same split twice?');
    expect(banner()!.querySelector('[data-testid="ibSplitMergeText"]')!.textContent).toBe(TEXT);
    expect([...banner()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Same split: use 2026-12-10', 'Two different splits']);
  });

  it('merge: confirm posts { action: merge } and reloads; apart likewise; a 409 ib-split-no-pair is worded and reloads', async () => {
    await mount(MERGE);
    await h.clickId('ibSplitMergeUse');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      "Move every run's answer to 2026-12-10 and remove your entry of 2026-12-08? Fills booked between the two days are then read with the split on 2026-12-10.",
    );
    // Cancel writes nothing.
    await h.click('Cancel');
    expect([calls.length, changed, h.dialogOpen()]).toEqual([0, 0, false]);
    await h.clickId('ibSplitMergeUse');
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: URL, body: { action: 'merge' } }]);
    expect([changed, h.dialogOpen()]).toEqual([1, false]);

    calls.reset();
    await h.clickId('ibSplitMergeApart');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Keep both splits? Both stay in every run's books and prices on this ticker.");
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: URL, body: { action: 'apart' } }]);
    expect(changed).toBe(2);

    // The pair is gone already: the refusal is worded, the page is read again, and the words stay once the banner has nothing to show.
    calls.reset();
    post.status = 409;
    post.json = { error: 'ib-split-no-pair' };
    await h.clickId('ibSplitMergeApart');
    await h.click('Confirm');
    expect(calls).toHaveLength(1);
    expect(alertText()).toBe('This was decided already.');
    expect(changed).toBe(3);
    await mount(null);
    expect(alertText()).toBe('This was decided already.');
    // A merge question that comes back, or a new send, starts without the old words.
    await mount(MERGE);
    expect(alertText()).toBeNull();
  });

  it('the "decided already" words go when the owner sends again', async () => {
    await mount(MERGE);
    post.status = 409;
    post.json = { error: 'ib-split-no-pair' };
    await h.clickId('ibSplitMergeApart');
    await h.click('Confirm');
    expect(alertText()).toBe('This was decided already.');
    post.status = 204;
    post.json = {};
    await h.clickId('ibSplitMergeApart');
    await h.click('Confirm');
    expect(alertText()).toBeNull();
  });

  it('a refusal that names runs is worded with them and stays in the dialog', async () => {
    await mount(MERGE);
    post.status = 409;
    post.json = { error: 'ib-split-merge-conflict', runs: [7] };
    await h.clickId('ibSplitMergeUse');
    await h.click('Confirm');
    expect(alertText()).toBe('Run #7 answered both days. Take one of its answers back first.');
    expect([changed, h.dialogOpen()]).toEqual([0, true]);
  });

  it('a merge that ends the cycle opens the cycle-end dialog and repeats with acceptCycleEnd', async () => {
    await mount(MERGE);
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    await h.clickId('ibSplitMergeUse');
    await h.click('Confirm');
    expect(document.querySelector('[data-testid="ibCycleEnd"]')!.textContent).toContain(CYCLE_END_TEXT.body);
    expect(calls).toHaveLength(1);
    expect(changed).toBe(0);
    post.status = 204;
    post.json = {};
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ method: 'POST', url: URL, body: { action: 'merge', acceptCycleEnd: CYCLE_ENDS_BODY.token } });
    expect(changed).toBe(1);
  });

  it('is in the Korean catalog too', () => {
    expect(lookup('ko', 'ib.splitMerge.title')).toBe('같은 분할이 두 번 반영되었나요?');
    expect(lookup('ko', 'ib.splitMerge.text', { num: 2, den: 1, ownerOn: '2026-12-08', providerOn: '2026-12-10' })).toBe(
      '2026-12-08자로 2대 1 분할을 직접 입력했고, 가격 제공처는 2026-12-10에 2대 1 분할을 보고했습니다. 지금은 둘 다 반영되므로 정할 때까지 주문이 나가지 않습니다.',
    );
    expect(lookup('ko', 'ib.splitMerge.merge', { providerOn: '2026-12-10' })).toBe('같은 분할: 2026-12-10 사용');
    expect(lookup('ko', 'ib.splitMerge.mergeConfirm', { ownerOn: '2026-12-08', providerOn: '2026-12-10' })).toBe(
      '모든 런의 답을 2026-12-10자로 옮기고 2026-12-08자로 입력한 분할을 삭제할까요? 두 날짜 사이에 기록한 체결은 2026-12-10의 분할 기준으로 다시 읽습니다.',
    );
    expect(lookup('ko', 'ib.splitMerge.apart')).toBe('서로 다른 분할');
    expect(lookup('ko', 'ib.splitMerge.apartConfirm')).toBe('두 분할을 모두 유지할까요? 이 종목의 모든 런의 장부와 가격에 둘 다 반영됩니다.');
    expect(lookup('ko', 'ibErr.ib-split-no-pair')).toBe('이미 결정되었습니다.');
  });
});
