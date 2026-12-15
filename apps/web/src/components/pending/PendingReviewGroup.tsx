// One group of the pending review (spec D1, D29): a run's trade day and side, or an IB day. Its head and its own buttons, the band over the two
// columns and their heads, its lines, the why notes of its pairing (D11) and IB's rows. Wide, the lines scroll sideways when the view is too
// small for three columns; narrow, each line is a card.
import { useId } from 'react';
import { useLang, useT, type Lang } from '../../i18n';
import { Badge } from '../ui';
import { ReviewNothing, ReviewReplaced } from './PendingReviewAssumed';
import { LINE_GRID, LINE_RULE, PendingReviewLine } from './PendingReviewLine';
import { ReviewHeads } from './PendingReviewSide';
import { heldByName, kindKey, sideWord, whyText } from './pendingReviewText';
import { ReviewToggle, type ReviewAction } from './PendingReviewToolbar';
import { CATEGORIES, counts, NOTHING_KEY, tickId, toggleState, type BucketPick, type TickId } from './pendingTicks';
import type { LineKind, RefusedKeyWire, ViewGroupWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

const KIND_ORDER: readonly LineKind[] = ['same', 'update', 'differs', 'new', 'booked-only'];

/** "Tue", in the page's language; a trade day has no zone. */
const weekdayOf = (day: string, lang: Lang): string =>
  new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

export interface PendingReviewGroupProps {
  group: ViewGroupWire;
  on: ReadonlySet<TickId>;
  onBox: (id: TickId, value: boolean) => void;
  /** The bucket picks, which the view keeps beside the ticks; they pass through to the adapter's left cells. */
  picks: ReadonlyMap<TickId, BucketPick>;
  onPick: (id: TickId, pick: BucketPick | null) => void;
  /** A press of one of the group's own buttons: it acts within this group. */
  onGroupAction: (action: ReviewAction) => void;
  adapter: ReviewAdapter;
  /** What the last press refused, by tick id (`${group.key}#${key}`; `${group.key}#N` for "Nothing filled"). */
  refused: ReadonlyMap<string, RefusedKeyWire>;
  narrow: boolean;
  /** The view's groups (this one may be among them): a line held by a refusal in the day's other group can then name it. */
  siblings?: readonly ViewGroupWire[];
  /** The view is reading or pressing: no box and no button works. */
  busy?: boolean;
}

export function PendingReviewGroup({ group, on, onBox, picks, onPick, onGroupAction, adapter, refused, narrow, siblings = [], busy = false }: PendingReviewGroupProps) {
  const t = useT();
  const { lang } = useLang();
  const headId = useId();
  const p = adapter.testIdPrefix;
  const gid = `${group.runId}-${group.key}`;
  const count = (key: string, n: number): string => (n === 1 ? t(`${key}One`) : t(key, { n }));

  const ticker = adapter.ticker?.(group) ?? null;
  const date = { weekday: weekdayOf(group.day, lang), date: group.day };
  const head = ticker === null ? t('pendingView.group.headDay', date) : t('pendingView.group.head', { ticker, ...date });
  const info =
    group.shots.length === 0
      ? null
      : [
          count('pendingView.group.info', group.shots.reduce((n, s) => n + s.rows, 0)),
          ...group.shots.map((s) => (s.rows === 1 ? t('pendingView.group.shotOne', { n: s.ordinal }) : t('pendingView.group.shot', { n: s.ordinal, rows: s.rows }))),
        ].join(' · ');
  const kinds = KIND_ORDER.map((kind) => ({ kind, n: group.lines.filter((l) => l.kind === kind).length }))
    .filter(({ n }) => n > 0)
    .map(({ kind, n }) => t('pendingView.group.kindCount', { n, kind: t(kindKey(kind)) }));
  const sorts = [group.side !== 'sell' ? t('pendingView.group.sortBuy') : '', group.side !== 'buy' ? t('pendingView.group.sortSell') : ''].filter((s) => s !== '');
  const leftBand = `${t('pendingView.left')} · ${count(group.assumed === null ? 'pendingView.band.rows' : 'pendingView.band.orders', group.lines.filter((l) => l.left !== null).length)}`;
  const rightBand = `${t('pendingView.right')} · ${count('pendingView.band.fills', group.lines.filter((l) => l.right !== null).length)}`;
  const whys = group.why.map((why) => whyText(t, group, why)).filter((text): text is string => text !== null);
  const groupHead = adapter.groupHead?.(group);

  /** A line's refusal: its own code before a `pending-day-held` of its other box. */
  const refusalOf = (...ids: (TickId | null)[]): RefusedKeyWire | undefined => {
    const found = ids.flatMap((id) => (id === null ? [] : [refused.get(id)])).filter((r): r is RefusedKeyWire => r !== undefined);
    return found.find((r) => r.error !== 'pending-day-held') ?? found[0];
  };
  const heldBy = (refusal: RefusedKeyWire | undefined): string | null =>
    refusal?.error === 'pending-day-held' ? heldByName(t, group, siblings, refusal.by) : null;
  const scope = [group];
  const n = counts(scope);
  const link = 'rounded px-1.5 py-px hover:enabled:bg-foreground/10 disabled:cursor-default disabled:opacity-40';
  const nothingRefusal = refusalOf(tickId(group, NOTHING_KEY));

  const rows = (
    <>
      {narrow ? (
        <p data-testid={`${p}Band-${gid}`} className="flex flex-wrap gap-x-2 gap-y-1 px-3 pb-2 text-[10.5px]">
          <span className="rounded bg-info/20 px-1 text-info">{leftBand}</span>
          <span className="rounded bg-foreground/10 px-1 text-foreground/80">{rightBand}</span>
        </p>
      ) : (
        <div data-testid={`${p}Band-${gid}`} className={`${LINE_GRID} text-[10.5px] font-semibold uppercase tracking-wider`}>
          <div className="bg-info/15 px-2.5 py-1 text-info">{leftBand}</div>
          <div className="bg-foreground/[0.03] px-1.5 py-1 text-center text-muted-foreground">{t('pendingView.match')}</div>
          <div className="bg-foreground/5 px-2.5 py-1 text-right text-foreground/80">{rightBand}</div>
        </div>
      )}
      <div data-testid={`${p}Heads-${gid}`} className={narrow ? '' : `${LINE_GRID} ${LINE_RULE}`}>
        <ReviewHeads place="left" strategy={adapter.strategy} narrow={narrow} />
        {!narrow && (
          <>
            <div className="border-x border-border/60" />
            <ReviewHeads place="right" strategy={adapter.strategy} narrow={false} />
          </>
        )}
      </div>
      {group.lines.map((line) => {
        const leftId = line.left === null ? null : tickId(group, line.left.key);
        const rightId = line.right === null ? null : tickId(group, line.right.key);
        const refusal = refusalOf(leftId, rightId);
        return (
          <PendingReviewLine
            key={leftId ?? rightId}
            line={line}
            group={group}
            on={on}
            onBox={onBox}
            picks={picks}
            onPick={onPick}
            adapter={adapter}
            refusal={refusal}
            heldBy={heldBy(refusal)}
            narrow={narrow}
            busy={busy}
          />
        );
      })}
      <ReviewNothing group={group} on={on} onBox={onBox} adapter={adapter} refusal={nothingRefusal} heldBy={heldBy(nothingRefusal)} narrow={narrow} busy={busy} />
      {whys.length > 0 && (
        <div data-testid={`${p}GroupWhy-${gid}`} className={`${LINE_RULE} space-y-1 px-3 py-1.5 text-[11px] text-muted-foreground`}>
          {whys.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      <ReviewReplaced group={group} adapter={adapter} narrow={narrow} />
    </>
  );

  return (
    <section data-testid={`${p}Group-${gid}`} aria-labelledby={headId} className="border-t border-border text-xs">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 pb-2 pt-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h4 id={headId} data-testid={`${p}GroupHead-${gid}`} className="flex items-baseline gap-2 whitespace-nowrap text-[13px] font-semibold tabular-nums">
            {group.side === null ? (
              <span className="inline-block rounded bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-medium text-violet-600 dark:text-violet-300">{t('pendingView.ib.day')}</span>
            ) : (
              <Badge tone={group.side === 'buy' ? 'info' : 'primary'}>{sideWord(t, group.side)}</Badge>
            )}{' '}
            <span>{head}</span>
          </h4>
          {info !== null && (
            <span data-testid={`${p}GroupInfo-${gid}`} className="text-[11px] text-muted-foreground">
              {info}
            </span>
          )}
        </div>
        <div role="group" aria-label={t('pendingView.group.links')} className="flex flex-wrap items-baseline gap-0.5 text-[11px] text-muted-foreground">
          <span aria-hidden="true">{t('pendingView.group.links')}</span>
          {CATEGORIES.map((cat) => (
            <ReviewToggle
              key={cat}
              small
              cat={cat}
              state={toggleState(scope, on, cat)}
              count={n[cat]}
              disabled={busy}
              testId={`${p}GroupToggle-${cat}-${gid}`}
              onPress={() => onGroupAction(cat)}
            />
          ))}
          <button type="button" data-testid={`${p}GroupMatch-${gid}`} disabled={busy} className={`${link} lowercase text-info`} onClick={() => onGroupAction('match')}>
            {t('pendingView.btn.match')}
          </button>
          <button type="button" data-testid={`${p}GroupClear-${gid}`} disabled={busy} className={`${link} lowercase`} onClick={() => onGroupAction('clear')}>
            {t('pendingView.btn.clear')}
          </button>
        </div>
        <p data-testid={`${p}GroupCounts-${gid}`} className="w-full text-[11px] text-muted-foreground">
          {kinds.length > 0 && <span className="lowercase">{kinds.join(' · ')}</span>}
          {kinds.length > 0 && ' · '}
          {sorts.join(' · ')}
        </p>
        {groupHead !== null && groupHead !== undefined && groupHead !== false && <div className="w-full">{groupHead}</div>}
      </header>
      {narrow ? rows : <div className="overflow-x-auto"><div className="min-w-[880px]">{rows}</div></div>}
    </section>
  );
}
