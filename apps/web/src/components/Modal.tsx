import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../i18n';
import { holdBackgroundInert } from './inert';

// Elements a keyboard user can land on inside a dialog: links, enabled form
// controls (not hidden inputs) and anything with a tabindex other than -1.
// No audio/video: no dialog in the app has any.
export const MODAL_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// A dialog's overlay, plain or alert: the element that carries its role.
const MODAL_OVERLAY = '[role=dialog], [role=alertdialog]';

// The control that had focus while each panel was mounted, so closing hands
// focus back to whatever opened it — an outer dialog's control when panels
// nest, the page button otherwise. `opener` is captured in render (see
// below), before children's autoFocus can move focus anywhere. Entries are
// never deleted: a later dialog's opener-chain walk may still pass through a
// closed panel (a step swap), and the WeakMap frees them with their nodes.
const modalOpeners = new WeakMap<Element, HTMLElement | null>();

/** Where focus starts in the panel, and where a Tab from behind the overlay
 * returns it: a `data-autofocus` child, else the body's first control. React
 * does not write `autoFocus` to the DOM, so a child that sets `autoFocus` also
 * sets `data-autofocus` to be findable here. */
export function modalInitialFocus(panel: HTMLElement): HTMLElement | null {
  const preferred = panel.querySelector<HTMLElement>('[data-autofocus]');
  if (preferred) return preferred;
  const body = panel.querySelector<HTMLElement>('[data-modal-body]');
  if (body) {
    const inBody = body.querySelector<HTMLElement>(MODAL_FOCUSABLE);
    if (inBody) return inBody;
  }
  return panel.querySelector<HTMLElement>(MODAL_FOCUSABLE);
}

// The control that had focus, plus the control to return to: when focus sat
// inside another panel (a popup opened from a popup's button), the host panel
// usually closes together with this one, taking its buttons down — so the
// host panel's own recorded opener replaces it. Resolution runs during
// render, while the host panel is still mounted and its opener recorded.
// `raw` is kept to honor "restore what I took" while it is still on screen.
function captureOpener(active: HTMLElement | null): { raw: HTMLElement | null; back: HTMLElement | null } {
  if (!active) return { raw: null, back: null };
  let back = active;
  const seen = new Set<Element>(); // panels already walked: no chasing a cycle
  for (
    let host = active.closest('[data-modal-panel]');
    host !== null && !seen.has(host);
    host = back?.closest('[data-modal-panel]') ?? null
  ) {
    seen.add(host);
    const chained = modalOpeners.get(host);
    if (!chained) break;
    back = chained;
  }
  return { raw: active, back };
}

/** A sticky bar's scroll margin would move the page to an opener that is already on screen; any part cut off counts as off it. */
function inViewport(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
}

/** Simple fixed-overlay modal used by the dialogs (pool edit, new run); `wide` makes room for side-by-side content.
 * Traps focus inside the panel, closes on Escape unless `closeOnEscape` is off, and returns focus to its opener.
 * `dismissible={false}` turns off the backdrop, the ✕ and Escape together (work in flight).
 * `alert` makes it an alert the owner answers: `role="alertdialog"` named by its title, with no ✕ and no close on the
 * backdrop, so the body's own button and Escape are the ways out.
 * The page behind is inert while it is open. */
export function Modal({
  title,
  onClose,
  wide = false,
  closeOnEscape = true,
  dismissible = true,
  alert = false,
  describedBy,
  returnFocus,
  children,
}: {
  title: string;
  onClose: () => void;
  wide?: boolean;
  /** Opt out of the Escape key for panels whose buttons carry the meaning. */
  closeOnEscape?: boolean;
  /** When false, nothing on the dialog's chrome closes it: backdrop, ✕ (disabled) and Escape. */
  dismissible?: boolean;
  /** An alert the owner answers: `role="alertdialog"`, named by its title, with no ✕ and no close on the backdrop. */
  alert?: boolean;
  /** The id of the element in the body that says what the dialog is about (`aria-describedby`). */
  describedBy?: string;
  /** The control focus goes to on close instead of the opener, when it is on screen and enabled by then. */
  returnFocus?: () => HTMLElement | null;
  children: React.ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Read when the panel goes away: the caller's function as the last render gave it.
  const returnTo = useRef(returnFocus);
  returnTo.current = returnFocus;
  // Captured during this panel's first render, so the value is already right
  // when an autoFocus child steals focus during the same commit — and so a
  // host panel that opens together with this one is still in the DOM while
  // its recorded opener is looked up.
  const [opener] = useState(() =>
    captureOpener(document.activeElement instanceof HTMLElement ? document.activeElement : null),
  );

  // Initial focus, the opener bookkeeping, and the restore on unmount — all
  // in one effect, so the cleanup still has the panel element after React
  // detaches the ref. The opener may be an outer dialog's control, so
  // restoring happens only when this panel goes away. A detached opener (the
  // row that opened it re-rendered away) gets nothing — focusing a dead node
  // would drop focus to <body> for no reason.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    modalOpeners.set(panel, opener.raw); // `opener` is state: fixed for the panel's lifetime.
    const overlay = panel.parentElement as HTMLElement; // the role="dialog" element
    const release = holdBackgroundInert(overlay);
    if (!panel.contains(document.activeElement)) modalInitialFocus(panel)?.focus();
    return () => {
      // First: StrictMode's simulated unmount gives the page back (the re-run
      // takes it again), and an opener that is still inert cannot take focus.
      release();
      // Two cases where restoring would steal focus from a dialog that is
      // taking over: StrictMode's simulated unmount (the panel is still
      // attached), and a successor dialog that already holds focus (a step
      // swap mounts the new panel before this cleanup runs).
      if (panel.isConnected) return;
      const owner = document.activeElement?.closest('[data-modal-panel]');
      if (owner && owner !== panel && owner.isConnected) return;
      const raw = modalOpeners.get(panel);
      const wanted = returnTo.current?.() ?? null;
      // The control the caller names, when it can take focus. Else what we
      // took if it is still on screen; otherwise the chained opener — the
      // host panel this one was opened from usually went down with it.
      // A dead chain end gets nothing: focusing a detached node would drop
      // focus to <body> for no reason.
      const target = wanted && wanted.isConnected && !wanted.matches(':disabled') ? wanted : raw && raw.isConnected ? raw : opener.back;
      if (target && target.isConnected) target.focus(inViewport(target) ? { preventScroll: true } : undefined);
    };
  }, []);

  // Escape and the Tab cycle, both from a window listener so they work
  // wherever focus sits. Only while open, so panels that nest get first
  // claim: a handler ignores the keystroke when its own panel is no longer
  // the top-most dialog, which is the one a real user is looking at.
  const onKeyDown = useCallback(
    (ev: KeyboardEvent) => {
      const panel = panelRef.current;
      if (!panel) return;
      // The dialog in use is the last one that is not inert: a dialog that
      // opened later holds every older one inert, wherever it sits in the document.
      const dialogs = Array.from(document.querySelectorAll(MODAL_OVERLAY)).filter((el) => el.closest('[inert]') === null);
      if (dialogs[dialogs.length - 1] !== panel.closest(MODAL_OVERLAY)) return; // another panel owns the keystroke
      if (ev.key === 'Escape') {
        if (!closeOnEscape || !dismissible) return; // opt-out: the buttons carry the meaning
        ev.preventDefault();
        onClose();
        return;
      }
      if (ev.key !== 'Tab') return;
      const focusables = Array.from(panel.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE));
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (!active || !panel.contains(active)) {
        // Focus escaped behind the overlay — pull it back to where it started.
        ev.preventDefault();
        (modalInitialFocus(panel) ?? first).focus();
        return;
      }
      if (active === panel) return; // tabbing off the container itself: natural order
      const index = focusables.indexOf(active);
      if (index === -1) return; // a control the selector does not cover
      ev.preventDefault();
      if (ev.shiftKey) (index === 0 ? last : focusables[index - 1]!).focus();
      else (index === focusables.length - 1 ? first : focusables[index + 1]!).focus();
    },
    [closeOnEscape, dismissible, onClose],
  );
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onKeyDown]);

  return (
    <div
      className="fixed inset-0 z-50 !m-0 flex items-start justify-center overflow-y-auto bg-background/70 p-4 pt-16 backdrop-blur-sm"
      onClick={dismissible && !alert ? onClose : undefined}
      role={alert ? 'alertdialog' : 'dialog'}
      aria-modal="true"
      aria-label={alert ? undefined : title}
      aria-labelledby={alert ? titleId : undefined}
      aria-describedby={describedBy}
    >
      <div
        ref={panelRef}
        data-modal-panel
        tabIndex={-1}
        className={`w-full ${wide ? 'max-w-4xl' : 'max-w-md'} rounded-lg border border-border bg-card p-4 shadow-lg`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-4">
          <h3 id={titleId} className="text-sm font-semibold">
            {title}
          </h3>
          {!alert && (
            <button
              type="button"
              aria-label={t('cancel')}
              className="text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!dismissible}
              onClick={onClose}
            >
              ✕
            </button>
          )}
        </div>
        <div data-modal-body>{children}</div>
      </div>
    </div>
  );
}
