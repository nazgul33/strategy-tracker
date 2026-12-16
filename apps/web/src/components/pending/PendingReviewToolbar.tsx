// The buttons of the pending review (spec D14, D29): "Tick:", the four kind toggles with their counts and states, "Match screenshots", "Clear",
// and the line that says what the last press did. The view owns the ticks: a press is reported, not applied here. On a narrow screen the row
// scrolls sideways instead of wrapping.
import { useId } from 'react';
import { useT } from '../../i18n';
import { CATEGORIES, counts, toggleState, type Category, type TickId, type ToggleState } from './pendingTicks';
import type { ViewGroupWire } from './pendingViewTypes';
import { NARROW_LINK } from './useNarrow';

export type ReviewAction = Category | 'match' | 'clear';

const TONE: Record<Category, { border: string; fill: string; text: string }> = {
  new: { border: 'border-positive', fill: 'bg-positive', text: 'text-positive' },
  updates: { border: 'border-warning', fill: 'bg-warning', text: 'text-warning' },
  differs: { border: 'border-violet-500', fill: 'bg-violet-500', text: 'text-violet-600 dark:text-violet-300' },
  bookedOnly: { border: 'border-destructive', fill: 'bg-destructive', text: 'text-destructive' },
};

export interface ReviewToggleProps {
  cat: Category;
  state: ToggleState;
  /** The lines of the category; at 0 the toggle is disabled. */
  count: number;
  /** The small form of a group's own buttons. */
  small?: boolean;
  disabled?: boolean;
  testId: string;
  onPress: () => void;
}

/** One kind toggle: on, off or mixed (some of its lines ticked), said by `aria-pressed`, by its mark and, mixed, by the word. */
export function ReviewToggle({ cat, state, count, small = false, disabled = false, testId, onPress }: ReviewToggleProps) {
  const t = useT();
  const tone = TONE[cat];
  const shape = small
    ? `rounded px-1.5 py-px lowercase hover:enabled:bg-foreground/10 ${NARROW_LINK} ${tone.text}`
    : `shrink-0 rounded-md border px-2.5 py-1 hover:enabled:bg-muted ${state === 'off' ? 'border-border' : tone.border} ${state === 'mixed' ? 'border-dashed' : ''} ${state === 'on' ? 'bg-muted' : ''}`;
  return (
    <button
      type="button"
      data-testid={testId}
      data-state={state}
      aria-pressed={state === 'on' ? 'true' : state === 'mixed' ? 'mixed' : 'false'}
      disabled={disabled || count === 0}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap disabled:cursor-default disabled:opacity-40 ${shape}`}
      onClick={onPress}
    >
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center rounded-sm border text-[9px] font-bold leading-none ${small ? 'h-2.5 w-2.5' : 'h-3 w-3'} ${tone.border} ${state === 'on' ? `${tone.fill} text-background` : ''}`}
      >
        {state === 'on' ? '✓' : state === 'mixed' ? <span className={`h-0.5 w-2/3 ${tone.fill}`} /> : null}
      </span>
      {t(`pendingView.btn.${cat}`, { n: count })}
      {state === 'mixed' && <span className={`text-[10px] ${tone.text}`}> {t('pendingView.btn.mixed')}</span>}
    </button>
  );
}

export interface PendingReviewToolbarProps {
  groups: readonly ViewGroupWire[];
  on: ReadonlySet<TickId>;
  onAction: (action: ReviewAction) => void;
  /** What the last button did; announced politely. */
  said: string | null;
  /** The view is reading or pressing: no button works. */
  busy?: boolean;
  testIdPrefix?: string;
}

export function PendingReviewToolbar({ groups, on, onAction, said, busy = false, testIdPrefix: p = 'pendingReview' }: PendingReviewToolbarProps) {
  const t = useT();
  const labelId = useId();
  const n = counts(groups);
  const plain = 'shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 hover:enabled:bg-muted disabled:cursor-default disabled:opacity-40';
  return (
    <div className="px-3 py-2 text-xs">
      <div
        data-testid={`${p}Tools`}
        role="group"
        aria-labelledby={labelId}
        className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 min-[960px]:flex-wrap min-[960px]:overflow-visible min-[960px]:pb-0"
      >
        <span id={labelId} className="mr-0.5 shrink-0 text-muted-foreground">
          {t('pendingView.tick')}
        </span>
        {CATEGORIES.map((cat) => (
          <ReviewToggle key={cat} cat={cat} state={toggleState(groups, on, cat)} count={n[cat]} disabled={busy} testId={`${p}Toggle-${cat}`} onPress={() => onAction(cat)} />
        ))}
        <span aria-hidden="true" className="mx-1 h-[18px] w-px shrink-0 bg-border" />
        <button type="button" data-testid={`${p}Match`} disabled={busy} className={`${plain} border border-info/60 text-info`} onClick={() => onAction('match')}>
          {t('pendingView.btn.match')}
        </button>
        <button type="button" data-testid={`${p}Clear`} disabled={busy} className={`${plain} text-muted-foreground`} onClick={() => onAction('clear')}>
          {t('pendingView.btn.clear')}
        </button>
      </div>
      <p data-testid={`${p}Said`} aria-live="polite" className="mt-1.5 min-h-[15px] text-[11px] text-muted-foreground">
        {said ?? ''}
      </p>
    </div>
  );
}
