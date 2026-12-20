// Input and query helpers shared by the web test fixtures. They need a registered DOM (window/document) at call time, not at import time.

export function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  // Bypass React's value tracker so onChange fires (same as user typing).
  const proto = el instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export function elementByTestId(id: string): Element {
  const el = document.querySelector(`[data-testid="${id}"]`);
  if (!el) throw new Error(`[${id}] not found`);
  return el;
}

/** The element of a test id, or null when none is shown. */
export function byId(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

/** The button whose whole text is `text`; throws when none is shown. */
export function buttonByText(text: string): HTMLButtonElement {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!button) throw new Error(`button [${text}] not found`);
  return button;
}

/** The alert's text: undefined when no alert is shown. */
export function alertText(): string | null | undefined {
  return document.querySelector('[role="alert"]')?.textContent;
}

/** The alert's text: null when no alert is shown. */
export function alertTextOrNull(): string | null {
  return document.querySelector('[role="alert"]')?.textContent ?? null;
}

/**
 * The "OK" of the popup of a press ("Not everything was written") when it is open and `el` is behind it, else null. The page behind an open
 * popup is inert in a browser, so a test's click helper answers the popup first, as the owner has to.
 */
export function pressAlertOkOver(el: Element): HTMLElement | null {
  const ok = document.querySelector<HTMLElement>('[data-testid="confirmCheckedAlertOk"]');
  return ok === null || ok.closest('[role="alertdialog"]')?.contains(el) ? null : ok;
}

export function inputByTestId(id: string): HTMLInputElement {
  const el = elementByTestId(id);
  if (!(el instanceof HTMLInputElement)) throw new Error(`[${id}] is not an input`);
  return el;
}

export function textareaByTestId(id: string): HTMLTextAreaElement {
  const el = elementByTestId(id);
  if (!(el instanceof HTMLTextAreaElement)) throw new Error(`[${id}] is not a textarea`);
  return el;
}
