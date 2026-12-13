import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VisionSummaryDto } from '../api.types';
import { summary } from '../testing/visionReview';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register().
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VisionSummary } = await import('./VisionSummary');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let asked: string[];
let answer: () => Promise<VisionSummaryDto>;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  asked = [];
  answer = async () => summary();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem('st-lang');
});

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function mount(reloadKey = 0) {
  const load = (period: string) => { asked.push(period); return answer(); };
  await act(async () => root.render(d(LangProvider, null, d(VisionSummary, { load, reloadKey }))));
  await flush();
}
const stat = (name: string) => container.querySelector(`[data-stat="${name}"]`);
const value = (name: string) => stat(name)?.querySelector('[data-value]')?.textContent;

describe('VisionSummary', () => {
  it('the summary shows the period\'s counts and the per-field line', async () => {
    answer = async () => summary({
      calls: 12, failed: { empty: 1, unparseable: 0, incompatible: 0, http: 1, timeout: 2 }, notConfigured: 3, fills: 30, invalid: 2, rows: 25, bookedAsRead: 18, bookedEdited: 5,
      editedBy: { side: 0, shares: 1, price: 3, date: 0, fee: 2, orderPrice: 0 }, rejected: 2, setAside: 1, duplicates: 4, reads: 40, dateNotRead: 6, feeNotRead: 7, open: 2, mask: { calls: 9, failed: 1 },
    });
    await mount();
    expect(value('calls')).toBe('12');
    expect(stat('calls')!.textContent).toContain('3 not set up');
    expect(value('failed')).toBe('4');
    expect(stat('failed')!.textContent).toContain('empty 1 · unreadable 0 · incompatible 0 · HTTP error 1 · timed out 2');
    expect(value('invalid')).toBe('2');
    expect(value('fills')).toBe('30');
    expect(value('rows')).toBe('25');
    expect(value('bookedAsRead')).toBe('18');
    expect(value('bookedEdited')).toBe('5');
    expect(stat('bookedEdited')!.textContent).toContain('side 0 · shares 1 · price 3 · date 0 · fee 2 · order price 0');
    expect(value('rejected')).toBe('2');
    expect(value('setAside')).toBe('1');
    expect(value('duplicates')).toBe('4');
    expect(value('dateNotRead')).toBe('6');
    expect(stat('dateNotRead')!.textContent).toContain('of 40 reads');
    expect(value('feeNotRead')).toBe('7');
    expect(stat('feeNotRead')!.textContent).toContain('of 40 reads');
    expect(value('reads')).toBe('40');
    expect(value('open')).toBe('2');
    expect(stat('open')!.textContent).toContain('waiting rows and open conflict reads');
    expect(container.querySelector('[data-testid="mask-line"]')!.textContent).toBe('Telegram privacy checks: 9, 1 failed');
  });

  it('shows the conflicts only when there are some, with what was applied and dismissed', async () => {
    await mount();
    expect(stat('conflicts')).toBeNull();
    answer = async () => summary({ conflicts: { applied: 2, dismissed: 1 } });
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-period="all"]')!.click(); });
    await flush();
    expect(value('conflicts')).toBe('3');
    expect(stat('conflicts')!.textContent).toContain('applied 2 · dismissed 1');
  });

  it('asks for the last 30 days first, and again for each period picked: 7, 30, 90 days or all time', async () => {
    await mount();
    expect(asked).toEqual(['30']);
    expect(container.querySelector('[data-period="30"]')!.getAttribute('aria-pressed')).toBe('true');
    for (const p of ['7', '90', 'all']) {
      await act(async () => { container.querySelector<HTMLButtonElement>(`[data-period="${p}"]`)!.click(); });
      await flush();
      expect(container.querySelector(`[data-period="${p}"]`)!.getAttribute('aria-pressed')).toBe('true');
    }
    expect(asked).toEqual(['30', '7', '90', 'all']);
  });

  it('shows no figures under a period they were not fetched for, whatever happens to the new request', async () => {
    answer = async () => summary({ calls: 12 });
    await mount();
    expect(value('calls')).toBe('12');
    let release!: () => void;
    answer = () => new Promise((resolve) => { release = () => resolve(summary({ calls: 5 })); });
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-period="7"]')!.click(); });
    await flush();
    expect(stat('calls')).toBeNull();
    expect(container.querySelector('[data-testid="mask-line"]')).toBeNull();
    release();
    await flush();
    expect(value('calls')).toBe('5');
  });

  it('a failed request for the new period hides the old figures and shows one error', async () => {
    answer = async () => summary({ calls: 12 });
    await mount();
    answer = async () => { throw new Error('boom'); };
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-period="7"]')!.click(); });
    await flush();
    expect(stat('calls')).toBeNull();
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('says how many of the booked fills were edited, as a rate; with nothing booked there is no rate', async () => {
    answer = async () => summary({ bookedAsRead: 18, bookedEdited: 5 });
    await mount();
    expect(container.querySelector('[data-testid="edited-rate"]')!.textContent).toBe('Edited: 5 of 23 booked (22%)');
    answer = async () => summary({ rejected: 3 });
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-period="7"]')!.click(); });
    await flush();
    expect(container.querySelector('[data-testid="edited-rate"]')).toBeNull();
  });

  it('puts a hint under Rejected and gives it no rate', async () => {
    answer = async () => summary({ bookedAsRead: 1, rejected: 3 });
    await mount();
    expect(stat('rejected')!.textContent).toContain('May include correct reads you did not want');
    expect(stat('rejected')!.textContent).not.toContain('%');
  });

  it('reads again when the page reloads', async () => {
    await mount(0);
    await mount(1);
    expect(asked).toHaveLength(2);
  });

  it('splits by model and prompt only when more than one appears', async () => {
    await mount();
    expect(container.querySelector('[data-testid="by-version"]')).toBeNull();
    answer = async () => summary({
      calls: 3,
      byVersion: [
        { ...summary({ calls: 2, bookedAsRead: 1, bookedEdited: 1 }), model: 'm-2', promptVersion: 'bbbbbbbbbbbb' },
        { ...summary({ calls: 1, rejected: 1 }), model: 'm-1', promptVersion: 'aaaaaaaaaaaa' },
      ],
    });
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-period="7"]')!.click(); });
    await flush();
    const rows = [...container.querySelectorAll('[data-testid="by-version"] tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(rows).toEqual([
      ['m-2', 'bbbbbbbbbbbb', '2', '0', '0', '1', '1', '0'],
      ['m-1', 'aaaaaaaaaaaa', '1', '0', '0', '0', '0', '1'],
    ]);
  });

  it('shows a failed read once, in the summary', async () => {
    answer = async () => { throw new Error('boom'); };
    await mount();
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(stat('calls')).toBeNull();
  });

  it('is in Korean when the language is Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    answer = async () => summary({ calls: 2, bookedAsRead: 3, bookedEdited: 1, rejected: 1, rows: 4, mask: { calls: 2, failed: 0 } });
    await mount();
    expect(stat('calls')!.textContent).toContain('읽기 시도');
    expect(container.querySelector('[data-period="7"]')!.textContent).toBe('최근 7일');
    expect(stat('rejected')!.textContent).toContain('반려');
    expect(stat('rows')!.textContent).toContain('확인 대기로 들어감');
    expect(container.querySelector('[data-testid="edited-rate"]')!.textContent).toBe('기록 4건 중 1건 수정 (25%)');
    expect(container.querySelector('[data-testid="mask-line"]')!.textContent).toBe('텔레그램 개인정보 확인: 2회, 실패 0회');
  });
});
