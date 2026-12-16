// Interaction helpers for the VR fill and cash dialog and panel tests. `act` comes from the test's dynamic react import,
// because react-dom has to load after GlobalRegistrator.register().
import type { act as ReactAct } from 'react';
import { elementByTestId, inputByTestId, pressAlertOkOver, setInputValue } from './dom';

export function vrDialogHelpers(act: typeof ReactAct) {
  async function flush() {
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));

  const choose = (id: string, value: string) =>
    act(async () => {
      const select = elementByTestId(id) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

  const findButton = (text: string, scope: ParentNode = document): HTMLButtonElement | undefined =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent === text);

  const button = (text: string, scope: ParentNode = document): HTMLButtonElement => {
    const btn = findButton(text, scope);
    if (!btn) throw new Error(`button [${text}] not found`);
    return btn;
  };

  /** Clicks as the owner can: an open popup of a press is answered with OK before anything behind it is clicked. */
  async function clickEl(el: HTMLElement) {
    const ok = pressAlertOkOver(el);
    if (ok !== null) await act(async () => ok.click());
    await act(async () => el.click());
    await flush();
  }

  /** Clicks a button by its text and lets the async handlers settle. */
  async function click(text: string, scope: ParentNode = document) {
    await clickEl(button(text, scope));
  }

  async function clickId(id: string) {
    await clickEl(elementByTestId(id) as HTMLElement);
  }

  /** Lets a press of the pending review, its re-read and what follows them run to the end. */
  async function settle() {
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  /** "Confirm checked" as the owner does it: press it, read the confirm step, press Confirm. */
  async function confirmChecked() {
    await clickId('vrReviewConfirm');
    await clickId('confirmCheckedGo');
    await settle();
  }

  /** The dialog's own submit button (a panel behind it can carry a button with the same text). */
  async function submit() {
    await act(async () => (document.querySelector('[role="dialog"] button[type="submit"]') as HTMLButtonElement).click());
    await flush();
  }

  /** Fires the form's submit event directly, skipping the browser's constraint validation. */
  async function submitForm() {
    const form = document.querySelector('[role="dialog"] form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
  }

  /** Escape as the focused control would send it (bubbling up to the window). */
  async function pressEscape() {
    await act(async () => {
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
  }

  const errorText = (): string | null => document.querySelector('[data-testid="error"]')?.textContent ?? null;
  const dialogOpen = (): boolean => document.querySelector('[role="dialog"]') !== null;
  const value = (id: string): string => inputByTestId(id).value;

  /** Types the text one key at a time, each key added to what the box shows then (a dropped key leaves the box as it was). */
  const typeKeys = async (id: string, text: string) => {
    for (const key of text) await type(id, value(id) + key);
  };

  return { flush, type, typeKeys, choose, findButton, button, click, clickId, settle, confirmChecked, submit, submitForm, pressEscape, errorText, dialogOpen, value };
}
