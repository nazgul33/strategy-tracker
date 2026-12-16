// The pending review of one or more runs (spec D14, D17, D21, D26, D29): a head per run, the toolbar, the groups and the footer. It keeps the
// ticks and, beside them, MR's bucket picks, and it runs the press: the confirm step, one request per run, the re-read that carries the ticks
// over, IB's questions, what a refused, stale or failed press leaves on the view, and the popup of a press that did not write everything.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { errorText } from '../../errortext';
import { useLang, useT } from '../../i18n';
import { EmptyNote } from '../ui';
import { ConfirmCheckedAlert } from './ConfirmCheckedAlert';
import { ConfirmCheckedDialog } from './ConfirmCheckedDialog';
import { ConfirmCheckedResult } from './ConfirmCheckedResult';
import { footerTotals } from './pendingOutcome';
import { asksOf, groupsAfterAsk, heldBy, isFailure, NOTHING_HELD, refusedShown, versionsOf, type AskEnd, type Held, type RunAnswer } from './pendingPress';
import { PendingReviewFooter } from './PendingReviewFooter';
import { PendingReviewGroup } from './PendingReviewGroup';
import { pressAlert, type PressAlert } from './pendingResultText';
import { groupName, runName } from './pendingReviewText';
import { PendingReviewToolbar, type ReviewAction } from './PendingReviewToolbar';
import {
  carryOver, carryPicks, clearTicks, counts, matchScreenshots, openingTicks, pressBodies, pressToggle, setBox, tickedLines,
  type BucketPick, type TickId,
} from './pendingTicks';
import type { IbAskWire, PressAcceptWire, ViewGroupWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';
import { useConfirmChecked } from './useConfirmChecked';
import { useNarrow } from './useNarrow';

export interface PendingReviewRun {
  runId: number;
  /**
   * Given, even as null, the run gets a head: its title ("MR run #12 · SOXL"), this node (what the page says of the run, such as what is
   * held) and how many groups wait. Absent, as on a run's own tab, the run has no head.
   */
  head?: ReactNode;
  groups: ViewGroupWire[];
}

export interface PendingReviewProps {
  runs: PendingReviewRun[];
  /** The view's day, as its answer gives it. */
  today: string;
  /** One adapter for every run shown. */
  adapter: ReviewAdapter;
  /** Reads the view again. It resolves once the page holds the answer and does not reject: a failed read is the page's to show. */
  reread: () => Promise<void>;
  /** The page is reading the view again: nothing can be ticked or pressed. */
  reading: boolean;
  /** A press is over, with its re-reads and questions: the page's other panels may show old figures. */
  onPressed?: () => void;
  /** A press begins (true) and is over (false), its re-reads and questions included: the page's own buttons rest in between. */
  onBusyChange?: (busy: boolean) => void;
}

/** The ticks and picks, and the groups they were last carried over to (`sig`: their runs, keys and versions). */
interface Ticks { sig: string; groups: readonly ViewGroupWire[]; on: ReadonlySet<TickId>; picks: ReadonlyMap<TickId, BucketPick> }
interface Said { key: string; params?: Record<string, string | number>; group?: ViewGroupWire }
/** What is left of a press once its re-read is on screen: the questions to ask, and the versions the confirm step showed. */
interface Flow { asks: { runId: number; ask: IbAskWire }[]; seen: ReadonlyMap<string, string> }

const signature = (groups: readonly ViewGroupWire[]): string => groups.map((g) => `${g.runId}:${g.key}:${g.version}`).join('|');

export function PendingReview({ runs, adapter, reread, reading, onPressed, onBusyChange }: PendingReviewProps) {
  const t = useT();
  const { lang } = useLang();
  const narrow = useNarrow();
  const confirm = useConfirmChecked(adapter);
  const shown = runs.flatMap((run) => run.groups);
  const sig = signature(shown);
  const [held, setHeld] = useState<Held>(NOTHING_HELD);
  const [stored, setTicks] = useState<Ticks>(() => ({ sig, groups: shown, on: openingTicks(shown), picks: new Map() }));
  let ticks = stored;
  if (stored.sig !== sig) {
    // A read brought other groups or versions: the ticks and the picks are carried over (D14) before anything is drawn from them.
    const prev = { ...stored, refusedDays: held.days };
    ticks = { sig, groups: shown, on: carryOver(prev, shown), picks: carryPicks(prev, shown) };
    setTicks(ticks);
  }
  const { on, picks } = ticks;
  const [said, setSaid] = useState<Said>({ key: 'pendingView.said.open' });
  const [step, setStep] = useState(false);
  const [keeps, setKeeps] = useState<ReadonlySet<TickId>>(new Set());
  const [flow, setFlow] = useState<Flow | null>(null);
  const [working, setWorking] = useState(false);
  // Whether the last press was made on a page of several runs: its result then names each run, even one that has left the view since.
  const [resultNamed, setResultNamed] = useState(false);
  // The popup of a press that did not write everything (decision 18), as that press ended; open until the owner's OK.
  const [alerted, setAlerted] = useState<PressAlert | null>(null);
  // How each run's question of this press ended when nothing more was sent for it.
  const askEnds = useRef(new Map<number, AskEnd>());
  const confirmButton = useRef<HTMLButtonElement>(null);
  const inPress = useRef(false);
  const refused = refusedShown(held, shown);
  const latest = useRef({ shown, on, picks, results: confirm.results, refused });
  latest.current = { shown, on, picks, results: confirm.results, refused };

  const p = adapter.testIdPrefix;
  const pressing = working || confirm.busy;
  const busy = reading || pressing;
  useEffect(() => {
    onBusyChange?.(pressing);
    // Told when the press starts or ends, not on every render of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressing]);
  const severalRuns = runs.some((run) => run.head !== undefined);
  const nameOfRun = (runId: number): string => runName(t, adapter.strategy, runId);
  const nameOf = (g: ViewGroupWire): string => groupName(t, lang, g, adapter.ticker?.(g) ?? null, severalRuns ? nameOfRun(g.runId) : null);

  const act = (action: ReviewAction, group?: ViewGroupWire) => {
    const scope = group === undefined ? undefined : { runId: group.runId, groupKey: group.key };
    const next = action === 'match' ? matchScreenshots(shown, on, scope) : action === 'clear' ? clearTicks(shown, on, scope) : pressToggle(shown, on, action, scope);
    setTicks({ ...ticks, on: next });
    const params: Said['params'] =
      action === 'match' ? { n: footerTotals(group === undefined ? shown : [group], next).ticked }
      : action === 'clear' ? undefined
      : { on: tickedLines(shown, next, action, scope), n: counts(shown, scope)[action] };
    setSaid({ key: `pendingView.said.${action}`, params, group });
  };
  const onBox = (id: TickId, value: boolean) => setTicks((prev) => ({ ...prev, on: setBox(shown, prev.on, id, value) }));
  const onPick = (id: TickId, pick: BucketPick | null) =>
    setTicks((prev) => {
      const next = new Map(prev.picks);
      if (pick === null) next.delete(id);
      else next.set(id, pick);
      return { ...prev, picks: next };
    });

  /** After a press: what its refused days hold, then the view read again; the questions wait until that read is on screen. */
  const land = async (answers: ReadonlyMap<number, RunAnswer>, pressed: readonly ViewGroupWire[], seen: Flow['seen'], waiting: Flow['asks'], again: boolean) => {
    setHeld((before) => heldBy(answers, pressed, again ? before : NOTHING_HELD));
    await reread();
    setFlow({ asks: [...asksOf(answers), ...waiting], seen });
  };

  const go = async () => {
    if (inPress.current) return;
    inPress.current = true;
    setWorking(true);
    setResultNamed(severalRuns);
    askEnds.current.clear();
    const answers = await confirm.press(pressBodies(shown, on, picks, keeps));
    setStep(false);
    await land(answers, shown, versionsOf(shown), [], false);
  };

  /**
   * Asks the next question of a press and, with the owner's accept, presses that run again; with none left, the press is over, and the popup
   * opens when its answers, the second presses' included, left something unwritten that is not a question the owner cancelled.
   */
  const answer = async ({ asks, seen }: Flow) => {
    const [next, ...waiting] = asks;
    if (next === undefined) {
      inPress.current = false;
      setFlow(null);
      setWorking(false);
      setAlerted(pressAlert(t, latest.current.results, askEnds.current, latest.current.shown, latest.current.refused));
      onPressed?.();
      return;
    }
    const sendable = () => groupsAfterAsk(latest.current.shown, seen, next.runId, next.ask.day);
    const waits = (groups: readonly ViewGroupWire[]) => groups.some((g) => g.day === next.ask.day);
    // `end`: how the question ends when nothing more is sent. An asking day that reads differently now has opened again and waits for the
    // owner: there is nothing to ask for. A question that fails sends nothing, as one the owner backs out of.
    let end: AskEnd | null = waits(sendable()) ? null : { how: 'changed' };
    let accept: PressAcceptWire | null = null;
    if (end === null && adapter.askAccept !== undefined) {
      try {
        accept = (await adapter.askAccept(next.ask)) ?? null;
        if (accept === null) end = { how: 'cancelled' };
      } catch (err) {
        end = { how: 'failed', error: errorText(err, t) };
      }
    }
    const groups = sendable();
    // While the question was open, another read made the asking day read differently or took it away: the accept is for a day the owner has
    // not seen as it is now.
    if (accept !== null && !waits(groups)) [accept, end] = [null, { how: 'changed' }];
    // Nothing is sent, and the ticks stay as the last read left them.
    if (accept === null) {
      if (end !== null) askEnds.current.set(next.runId, end);
      setFlow({ asks: waiting, seen });
      return;
    }
    const answers = await confirm.press(pressBodies(groups, latest.current.on, latest.current.picks, keeps, accept), true);
    await land(answers, groups, seen, waiting, true);
  };
  useEffect(() => {
    if (flow !== null) void answer(flow);
    // Once per landed press; `answer` reads the view as it is then through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);

  const failureOf = (runId: number): string | null => {
    const result = confirm.results.get(runId);
    return result !== undefined && isFailure(result) ? result.error : null;
  };
  const saidText = said.group === undefined ? t(said.key, said.params) : `${nameOf(said.group)}: ${t(said.key, said.params)}`;
  const dim = 'text-[11px] text-muted-foreground';

  return (
    <div data-testid={p}>
      <ConfirmCheckedResult results={confirm.results} errorText={adapter.errorText} runName={resultNamed ? nameOfRun : undefined} />
      {shown.length === 0 ? (
        <div data-testid={`${p}Empty`}>
          <EmptyNote>{t('pendingView.empty')}</EmptyNote>
        </div>
      ) : (
        <>
          <PendingReviewToolbar groups={shown} on={on} onAction={(action) => act(action)} said={saidText} busy={busy} />
          {runs.map((run) => {
            const failure = failureOf(run.runId);
            const ticker = run.groups[0] === undefined ? null : (adapter.ticker?.(run.groups[0]) ?? null);
            return (
              <Fragment key={run.runId}>
                {(run.head !== undefined || failure !== null) && (
                  <div data-testid={`${p}Run-${run.runId}`} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t border-border bg-muted/40 px-3 py-2">
                    <h3 data-testid={`${p}RunTitle-${run.runId}`} className="text-[13px] font-semibold">
                      {ticker === null ? nameOfRun(run.runId) : t('pendingView.run.head', { strategy: adapter.strategy.toUpperCase(), id: run.runId, ticker })}
                    </h3>
                    {run.head !== undefined && run.head !== null && <span className={dim}>{run.head}</span>}
                    <span data-testid={`${p}RunCount-${run.runId}`} className={dim}>
                      {run.groups.length === 1 ? t('pendingView.run.groupsOne') : t('pendingView.run.groups', { n: run.groups.length })}
                    </span>
                    {failure !== null && (
                      <p role="alert" data-testid={`${p}RunError-${run.runId}`} className="w-full whitespace-pre-line text-xs text-destructive">
                        {failure}
                      </p>
                    )}
                  </div>
                )}
                {run.groups.map((group) => (
                  <PendingReviewGroup
                    key={`${group.runId}-${group.key}`}
                    group={group}
                    siblings={shown}
                    on={on}
                    onBox={onBox}
                    picks={picks}
                    onPick={onPick}
                    onGroupAction={(action) => act(action, group)}
                    adapter={adapter}
                    refused={refused}
                    narrow={narrow}
                    busy={busy}
                  />
                ))}
              </Fragment>
            );
          })}
          <PendingReviewFooter
            groups={shown}
            on={on}
            nameOf={nameOf}
            blocked={adapter.blocks?.(shown, on, picks) ?? null}
            busy={busy}
            testIdPrefix={p}
            confirmRef={confirmButton}
            onConfirm={() => {
              setKeeps(new Set());
              setStep(true);
            }}
          />
        </>
      )}
      {step && (
        <ConfirmCheckedDialog
          groups={shown}
          on={on}
          keeps={keeps}
          onKeep={(id, keep) =>
            setKeeps((prev) => {
              const next = new Set(prev);
              if (keep) next.add(id);
              else next.delete(id);
              return next;
            })
          }
          onConfirm={() => void go()}
          onBack={() => setStep(false)}
          busy={busy}
          nameOf={nameOf}
        />
      )}
      {alerted !== null && (
        <ConfirmCheckedAlert
          alert={alerted}
          errorText={adapter.errorText}
          runName={resultNamed ? nameOfRun : undefined}
          onClose={() => setAlerted(null)}
          returnFocus={() => confirmButton.current}
        />
      )}
    </div>
  );
}
