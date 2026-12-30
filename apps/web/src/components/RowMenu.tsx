import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';

export interface RowMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  hint?: string;
}

const ENABLED = '[role="menuitem"]:not([aria-disabled="true"])';
const GAP = 4;

/** Right-aligned with the button; above it in the lower half of the screen, since scrolling to reach the list would close it. */
function placeBy(button: HTMLElement): CSSProperties {
  const rect = button.getBoundingClientRect();
  const right = Math.max(GAP, document.documentElement.clientWidth - rect.right);
  return rect.top > window.innerHeight / 2
    ? // Upward by its own height: a `bottom` would need the height fixed elements are placed in, which a phone's address bar changes.
      { position: 'fixed', right, top: rect.top - GAP, transform: 'translateY(-100%)' }
    : { position: 'fixed', right, top: rect.bottom + GAP };
}

/** A "..." button (`id`, `aria-label={label}`, `aria-haspopup="menu"`, `aria-expanded`) and, while open, a `role="menu"` list of `role="menuitem"` buttons carrying each item's `id`. */
export function RowMenu({ id, label, items }: { id: string; label: string; items: readonly RowMenuItem[] }) {
  // The list's style while open, null while closed.
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const open = place !== null;
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = () => setPlace(null);
  const closeToButton = () => {
    buttonRef.current?.focus({ preventScroll: true });
    close();
  };
  // For a close the user did not ask for: focus goes back only if the list had it (<body>: its focused item was taken out).
  const dismiss = () => {
    const at = document.activeElement;
    if (at === document.body || listRef.current?.contains(at)) closeToButton();
    else close();
  };

  const itemIds = items.map((item) => item.id).sort().join(' ');
  const idsSeen = useRef(itemIds);
  useLayoutEffect(() => {
    if (idsSeen.current === itemIds) return;
    idsSeen.current = itemIds;
    if (open) dismiss();
  }, [itemIds]);

  useEffect(() => {
    if (!open) return;
    const list = listRef.current!;
    (list.querySelector<HTMLElement>(ENABLED) ?? list.querySelector<HTMLElement>('[role="menuitem"]'))?.focus({ preventScroll: true });
    const onClick = (e: Event) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    // Left open, a re-read on return could move its row from beside it. These close without moving focus: the window is not being used.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') close();
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('visibilitychange', onVisibility);
    // Not capturing: an element's blur does not bubble, so only the window's own gets here.
    window.addEventListener('blur', close);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', close);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    // Tab is not prevented: focus moves on from the button.
    if (e.key === 'Tab') return closeToButton();
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // a dialog around the table stays open
      return closeToButton();
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...listRef.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const from = all.indexOf(document.activeElement as HTMLElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const start = from === -1 && step === -1 ? 0 : from;
    for (let n = 1; n <= all.length; n++) {
      const next = all[(start + step * n + all.length * n) % all.length]!;
      if (next.matches(ENABLED)) return next.focus();
    }
  };

  return (
    <div ref={wrapRef} className="inline-block" onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        id={id}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded px-2 py-0.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => (open ? close() : setPlace(placeBy(buttonRef.current!)))}
      >
        ...
      </button>
      {place && (
        <div
          ref={listRef}
          role="menu"
          aria-label={label}
          style={place}
          className="z-40 min-w-[10rem] max-w-[16rem] whitespace-normal rounded border border-border bg-card py-1 text-left shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              id={item.id}
              role="menuitem"
              tabIndex={-1}
              aria-disabled={item.disabled || undefined}
              className={`block w-full px-3 py-1.5 text-left text-sm ${item.disabled ? 'cursor-default text-muted-foreground' : 'text-foreground hover:bg-muted focus:bg-muted'}`}
              onClick={() => {
                if (item.disabled) return;
                // The button has focus and the list is gone before onSelect: a dialog it opens returns focus there.
                flushSync(closeToButton);
                item.onSelect();
              }}
            >
              {item.label}
              {item.disabled && item.hint !== undefined && <span className="block text-[11px] leading-snug">{item.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
