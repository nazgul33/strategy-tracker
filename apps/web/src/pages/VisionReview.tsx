// Screenshots kept for review: what vision read, and what the operator booked.
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import { VisionReviewEntry } from '../components/VisionReviewEntry';
import { VisionSummary } from '../components/VisionSummary';
import { useAsync } from '../components/hooks';
import { Button, EmptyNote, ErrorNote, Spinner } from '../components/ui';
import { useT } from '../i18n';
import { visionReviewErrorText } from '../visionreviewerrors';
import type { VisionReviewProps } from '../visionreviewsources';

const without = (errors: Record<number, unknown>, id: number) => {
  const { [id]: _dropped, ...rest } = errors;
  return rest;
};

// The source is fixed for the life of the page: the app keys the page by strategy, so a switch
// to another strategy's address mounts a new page and reads again.
export function VisionReviewPage({ source, runHref }: VisionReviewProps) {
  const t = useT();
  const { data, error, failure, loading, reload } = useAsync(() => source.list(), []);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [lastDeleteId, setLastDeleteId] = useState<number | null>(null);
  const [deleteErrors, setDeleteErrors] = useState<Record<number, unknown>>({});
  const [listDismissed, setListDismissed] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [reloads, setReloads] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const [headingRequests, setHeadingRequests] = useState(0);

  // A finished delete removes the card that held focus, and a dismissed error removes its own
  // Dismiss button; give focus to the heading unless it already sits on something. Runs after
  // the commit that dropped the element.
  useEffect(() => {
    if (headingRequests === 0) return;
    const active = document.activeElement;
    if (active === null || active === document.body) heading.current?.focus();
  }, [headingRequests]);

  const dismiss = (apply: () => void) => {
    apply();
    setHeadingRequests((n) => n + 1);
  };

  const remove = async (id: number) => {
    setBusyId(id);
    setLastDeleteId(id);
    setListDismissed(false);
    setDeleteErrors((current) => without(current, id));
    let failed = false;
    try {
      await source.remove(id);
    } catch (err) {
      // Already gone is what the operator wanted.
      if (!(err instanceof ApiError && err.code === 'not-found')) {
        failed = true;
        setDeleteErrors((current) => ({ ...current, [id]: err }));
      }
    } finally {
      await reload();
      setBusyId(null);
      if (!failed) setHeadingRequests((n) => n + 1);
    }
  };

  const cancel = (id: number) => {
    setDeleteErrors((current) => without(current, id));
    setLastDeleteId((current) => (current === id ? null : current));
  };

  const refresh = async () => {
    setListDismissed(false);
    setReloading(true);
    setReloads((n) => n + 1);
    await reload();
    setReloading(false);
  };

  // Every error is visible exactly once: in its card while that card is listed and idle,
  // otherwise at page level until dismissed. Every reload except Reload follows a delete, so a
  // list error belongs to the card of the last delete, except while that card's own request is in
  // flight.
  const listText = error === undefined ? null : visionReviewErrorText(failure, t);
  const listed = (id: number | null) => id !== null && !!data?.some((e) => e.captureId === id);
  const has = (id: number) => id in deleteErrors;
  const cardListError = listed(lastDeleteId) && busyId !== lastDeleteId && !has(lastDeleteId!);
  const entryError = (id: number): string | null =>
    has(id) ? visionReviewErrorText(deleteErrors[id], t) : cardListError && id === lastDeleteId ? listText : null;
  const pageListError = cardListError || listDismissed ? null : listText;
  const pageDeleteIds = Object.keys(deleteErrors)
    .map(Number)
    .filter((id) => !listed(id));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold">{t('visionReviewTitle')}</h1>
        <Button busy={reloading} disabled={busyId !== null} onClick={() => void refresh()}>
          {t('reload')}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t('visionReviewIntro')}</p>
      <VisionSummary load={source.summary} reloadKey={reloads} />
      {pageListError && <ErrorNote message={pageListError} onDismiss={() => dismiss(() => setListDismissed(true))} />}
      {pageDeleteIds.map((id) => (
        <ErrorNote
          key={id}
          message={visionReviewErrorText(deleteErrors[id], t)}
          onDismiss={() => dismiss(() => setDeleteErrors((current) => without(current, id)))}
        />
      ))}
      {loading && !data && <Spinner />}
      {data && data.length === 0 && <EmptyNote>{t('visionReviewEmpty')}</EmptyNote>}
      {data?.map((entry) => (
        <VisionReviewEntry
          key={entry.captureId}
          entry={entry}
          runHref={runHref(entry.runId)}
          busy={busyId === entry.captureId}
          deleteDisabled={busyId !== null || reloading}
          error={entryError(entry.captureId)}
          onDelete={() => void remove(entry.captureId)}
          onCancel={() => cancel(entry.captureId)}
          onSampleChanged={() => void reload()}
        />
      ))}
    </div>
  );
}
