// The confirm step of "Confirm checked" (spec D23, D29): per group, what the press books, deletes, replaces, applies, settles and clears, the
// lines that would book an order twice, and a keep box for each ticked edited row whose screenshot can still be kept. "Confirm" sends; "Back"
// and Escape return to the view. Nothing closes the step while the request runs or the view is read again.
import { useLang, useT } from '../../i18n';
import { Button, Modal } from '../ui';
import { stepIsEmpty, stepLists } from './pendingOutcome';
import { fillWords, groupName } from './pendingReviewText';
import { tickId, type TickId } from './pendingTicks';
import type { ViewGroupWire, ViewLineWire } from './pendingViewTypes';

export interface ConfirmCheckedDialogProps {
  groups: readonly ViewGroupWire[];
  on: ReadonlySet<TickId>;
  /** The left rows whose screenshot the owner asked to keep. */
  keeps: ReadonlySet<TickId>;
  onKeep: (id: TickId, keep: boolean) => void;
  onConfirm: () => void;
  onBack: () => void;
  /** The request runs, or the view is being read again: nothing can be pressed. */
  busy: boolean;
  /** A group as a sentence names it; absent, its side and day. */
  nameOf?: (g: ViewGroupWire) => string;
}

function StepList({ testId, head, items, tone = '' }: { testId: string; head: string; items: string[]; tone?: string }) {
  if (items.length === 0) return null;
  return (
    <div data-testid={testId}>
      <p className={`font-medium ${tone}`}>{head}</p>
      <ul className="ml-5 list-disc tabular-nums text-muted-foreground">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export function ConfirmCheckedDialog({ groups, on, keeps, onKeep, onConfirm, onBack, busy, nameOf }: ConfirmCheckedDialogProps) {
  const t = useT();
  const { lang } = useLang();
  /** A line with both boxes ticked: the booked fill, then what takes its place. */
  const swap = (line: ViewLineWire): string => `${fillWords(t, line.right!)} → ${fillWords(t, line.left!)}`;

  return (
    <Modal title={t('pendingView.step.title')} onClose={onBack} dismissible={!busy}>
      <div data-testid="confirmCheckedStep" className="space-y-3 text-sm">
        {groups.map((g) => {
          const s = stepLists(g, on);
          if (stepIsEmpty(s)) return null;
          const gid = `${g.runId}-${g.key}`;
          return (
            <section key={gid} data-testid={`confirmCheckedGroup-${gid}`} className="space-y-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0">
              <h4 className="text-[13px] font-semibold tabular-nums">{nameOf?.(g) ?? groupName(t, lang, g)}</h4>
              <StepList testId={`confirmCheckedBooks-${gid}`} head={t('pendingView.step.books', { n: s.books.length })} items={s.books.map((l) => fillWords(t, l.left!))} tone="text-positive" />
              <StepList testId={`confirmCheckedDeletes-${gid}`} head={t('pendingView.step.deletes', { n: s.deletes.length })} items={s.deletes.map((l) => fillWords(t, l.right!))} tone="text-destructive" />
              <StepList testId={`confirmCheckedReplaces-${gid}`} head={t('pendingView.step.replaces', { n: s.replaces.length })} items={s.replaces.map(swap)} />
              <StepList testId={`confirmCheckedApplies-${gid}`} head={t('pendingView.step.applies', { n: s.applies.length })} items={s.applies.map(swap)} />
              <StepList testId={`confirmCheckedSettles-${gid}`} head={t('pendingView.step.settles', { n: s.settles.length })} items={s.settles.map((o) => fillWords(t, o))} tone="text-positive" />
              {s.nothing && (
                <p data-testid={`confirmCheckedNothing-${gid}`} className="font-medium">
                  {t('pendingView.ib.nothingFilled')}: {t('pendingView.out.nothingFilled')}
                </p>
              )}
              <StepList testId={`confirmCheckedNotFilled-${gid}`} head={t('pendingView.step.notFilled', { n: s.notFilled.length })} items={s.notFilled.map((o) => fillWords(t, o))} />
              {s.clears > 0 && (
                <p data-testid={`confirmCheckedClears-${gid}`} className="text-muted-foreground">
                  {t('pendingView.step.clears', { n: s.clears })}
                </p>
              )}
              {s.twice.length > 0 && (
                <div data-testid={`confirmCheckedTwice-${gid}`} className="font-semibold text-warning">
                  {s.twice.map((l) => (
                    <p key={l.left!.key}>
                      <span aria-hidden="true">⚠ </span>
                      {t('pendingView.step.twice', { line: fillWords(t, l.left!) })}
                    </p>
                  ))}
                </div>
              )}
              {s.keepable.map((row) => {
                const id = tickId(g, row.key);
                return (
                  <label key={id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      data-testid={`confirmCheckedKeep-${id}`}
                      className="h-3.5 w-3.5"
                      checked={keeps.has(id)}
                      disabled={busy}
                      onChange={(e) => onKeep(id, e.target.checked)}
                    />
                    <span>
                      {t('pendingView.step.keep')}: {fillWords(t, row)}
                    </span>
                  </label>
                );
              })}
            </section>
          );
        })}
        <div className="flex items-center gap-3 pt-1">
          <Button data-testid="confirmCheckedBack" disabled={busy} onClick={onBack}>
            {t('pendingView.step.back')}
          </Button>
          <Button variant="primary" data-testid="confirmCheckedGo" busy={busy} onClick={onConfirm}>
            {t('pendingView.step.go')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
