// What the tests of MR's pending review read and press: the view's boxes, a row's bucket picker and "Confirm checked". `act` comes from the
// test's dynamic react import, because react-dom has to load after GlobalRegistrator.register().
import type { act as ReactAct } from 'react';
import { elementByTestId, pressAlertOkOver } from './dom';
import type { FetchCalls } from './fetchStub';
import { vrDialogHelpers } from './vrDialog';

export function mrReviewKit(act: typeof ReactAct) {
  const h = vrDialogHelpers(act);
  const byId = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const btn = (id: string): HTMLButtonElement => elementByTestId(id) as HTMLButtonElement;
  const text = (id: string): string | null => elementByTestId(id).textContent;
  const ids = (pattern: RegExp): string[] =>
    [...document.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')!).filter((id) => pattern.test(id));
  /** The box of a side (`L41`, `C7`, `R10`) in the group `<day>:<side>`. */
  const box = (group: string, key: string): HTMLInputElement => elementByTestId(`mrReviewBox-${group}#${key}`) as HTMLInputElement;
  /** Ticks or unticks a box as the owner can: an open popup of a press is answered with OK first. */
  const clickBox = async (group: string, key: string): Promise<void> => {
    const ok = pressAlertOkOver(box(group, key));
    if (ok !== null) await act(async () => ok.click());
    await act(async () => box(group, key).click());
  };
  /** The bucket picker of a left row, by its key. */
  const picker = (key: string): HTMLSelectElement => elementByTestId(`mrPendingBucket-${key}`) as HTMLSelectElement;
  const options = (key: string): (string | null)[] => [...picker(key).options].map((o) => o.textContent);
  const pick = (key: string, value: string) => h.choose(`mrPendingBucket-${key}`, value);

  /** "Confirm checked" as the owner does it: press it, read the confirm step, press Confirm, and let the press and its re-read end. */
  async function confirmChecked(): Promise<void> {
    await h.clickId('mrReviewConfirm');
    await h.clickId('confirmCheckedGo');
    await h.settle();
  }

  /** The groups of each press sent so far, in order. */
  const pressed = (calls: FetchCalls) =>
    calls.filter((c) => c.url.endsWith('/confirm-checked')).map((c) => (c.body as { groups: { day: string; take: unknown[]; delete: string[] }[] }).groups);

  return { h, byId, btn, text, ids, box, clickBox, picker, options, pick, confirmChecked, pressed };
}
