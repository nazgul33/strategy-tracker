import { useEffect, useRef, useState } from 'react';
import { ApiError, api, type BucketIntent, type PendingFillDto, type PendingOverrides } from '../../api';
import { autoFeeUsd } from '../../autofee';
import { errorText, isSplitRefusal } from '../../errortext';
import { costPercentText } from '../../format';
import { useT } from '../../i18n';
import { patchRowValues, type RowValues } from '../../pendingvalues';
import { useAsync, useRefreshOnFocus } from '../hooks';
import { EmptyNote, TableWrap } from '../ui';
import { DefaultFeePrompt } from './DefaultFeePrompt';
import { KeepImagePrompt } from './KeepImagePrompt';
import { KeepNoticeList, useKeepNotices, type KeepNotices } from './KeepNotices';
import { PendingReviewDialog } from './PendingReviewDialog';
import { PendingRow, initialRowValues } from './PendingRow';
import { PendingTableHead } from './PendingTableHead';
import { asksAboutImage, buildOverrides, type Decision } from './pendingDecision';

// Unrecognized screenshot fills. Every field is one control pre-filled with what
// vision detected; confirm sends only the fields that differ from that
// (pendingEdits), so an untouched confirm posts no overrides. A 409 on confirm is
// either ticker-mismatch (integrity guard: the pending row's ticker ≠ the run's
// ticker — the untouched row stays visible for rejection) or the row was
// already handled elsewhere.
//
// A changed `refreshKey` re-reads the list in place (silent: rows, typed edits, the
// open prompt and the review dialog all stay), so a host can refresh the rows
// without remounting the table.
export function PendingTable({
  runId,
  notices: inherited,
  refreshKey,
}: {
  runId?: number;
  notices?: KeepNotices;
  refreshKey?: string | number;
}) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.listPending(), []);
  const seenKey = useRef(refreshKey);
  useEffect(() => {
    if (seenKey.current === refreshKey) return;
    seenKey.current = refreshKey;
    void reload();
  }, [refreshKey, reload]);
  // Each row carries the server's `today`: a tab left open past New York midnight re-reads it on return.
  useRefreshOnFocus(() => void reload());
  // Notices live upstream when given one (the run page keeps them across tab
  // switches); standalone the table owns its list.
  const own = useKeepNotices();
  const notices = inherited ?? own;
  const [buckets, setBuckets] = useState<Record<number, string>>({});
  // What each row's buy choice read as when it was picked (start an empty bucket, add to a held one); the server checks it.
  const [intents, setIntents] = useState<Record<number, BucketIntent | undefined>>({});
  // Rows whose last confirm the server refused with `choose-bucket`.
  const [refused, setRefused] = useState<Record<number, true>>({});
  const [edited, setEdited] = useState<Record<number, RowValues>>({});
  const [reviewId, setReviewId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);

  const visible = (data ?? []).filter((r) => runId === undefined || r.runId === runId);
  const reviewing = visible.find((r) => r.id === reviewId);

  const valuesFor = (r: PendingFillDto) => edited[r.id] ?? initialRowValues(r);
  const patchValues = (r: PendingFillDto, patch: Partial<RowValues>) =>
    setEdited((prev) => ({ ...prev, [r.id]: patchRowValues(r, prev[r.id] ?? initialRowValues(r), patch) }));
  const setValues = (r: PendingFillDto, values: RowValues) => setEdited((prev) => ({ ...prev, [r.id]: values }));

  const reportError = async (err: unknown, row?: PendingFillDto) => {
    if (err instanceof ApiError && err.code === 'choose-bucket' && row) {
      setRefused((prev) => ({ ...prev, [row.id]: true }));
      setActionError(errorText(err, t, 'fillErr'));
    } else if (err instanceof ApiError && err.code === 'ticker-mismatch') {
      // The row is untouched — do NOT reload; it must stay visible so the
      // user can reject it.
      setActionError(t('pendingTickerMismatch'));
    } else if (isSplitRefusal(err) || (err instanceof ApiError && err.code === 'run-closed')) {
      // The run is held for a split, or was closed meanwhile: the row is untouched and stays pending (Reject still works).
      setActionError(errorText(err, t));
    } else if (err instanceof ApiError && err.code === 'bucket-changed' && row) {
      // The row is untouched and stays pending: ask again on the buckets as they are now.
      setActionError(t('fillErr.bucket-changed', { n: Number(buckets[row.id]) + 1 }));
      setBuckets((prev) => ({ ...prev, [row.id]: '' }));
      setIntents((prev) => ({ ...prev, [row.id]: undefined }));
      await reload();
    } else if (err instanceof ApiError && err.status === 409) {
      setActionError(t('pendingAlreadyHandled'));
      await reload();
    } else {
      setActionError(errorText(err, t, 'fillErr'));
    }
  };

  const submit = async ({ row, values, action, overrides }: Decision, keepImage?: boolean) => {
    setBusyId(row.id);
    try {
      const res =
        action === 'confirm'
          ? await api.confirmPending(row.id, overrides, keepImage)
          : await api.rejectPending(row.id, keepImage);
      // The server keeps the screenshot before it flips the row, so on a
      // keep-requested action `archived: false` means only the review record
      // failed: name the fill in a warning that outlives the next action,
      // not an error the next action clears away. `reload()` never throws
      // (a failed read lands in `error`); adding first just keeps the notice
      // independent of that.
      if (keepImage === true && !res.archived) {
        notices.add({
          action: action === 'confirm' ? 'book' : 'reject',
          ticker: row.ticker,
          side: values.side,
          shares: values.shares.trim(),
          price: values.price.trim(),
          date: values.filledOn.trim(),
        });
      }
      await reload();
    } catch (err) {
      await reportError(err, row);
    } finally {
      setBusyId(null);
    }
  };

  const act = async (r: PendingFillDto, action: 'confirm' | 'reject') => {
    setActionError(null);
    const values = valuesFor(r);
    let overrides: PendingOverrides | undefined;
    try {
      if (action === 'confirm') overrides = buildOverrides(t, r, values, buckets[r.id] ?? '', intents[r.id]);
    } catch (err) {
      await reportError(err);
      return;
    }
    const next: Decision = { row: r, values, action, overrides, stage: 'keep' };
    if (action === 'confirm' && values.fee.trim() === '' && autoFeeUsd(values.shares, values.price, r.costPpm) !== '') {
      setDecision({ ...next, stage: 'fee' });
    } else if (asksAboutImage(next)) setDecision(next);
    else await submit(next);
  };

  const acceptDefaultFee = (current: Decision) => {
    if (asksAboutImage(current)) {
      setDecision({ ...current, stage: 'keep' });
    } else {
      setDecision(null);
      void submit(current);
    }
  };

  if (loading) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {actionError && (
        <p data-testid="pendingActionError" role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      )}
      <KeepNoticeList notices={notices} />
      {visible.length === 0 ? (
        <EmptyNote>{t('pendingEmpty')}</EmptyNote>
      ) : (
        <TableWrap separate>
          <PendingTableHead />
          <tbody>
            {visible.map((r) => (
              <PendingRow
                key={r.id}
                row={r}
                values={valuesFor(r)}
                onChange={(patch) => {
                  // A bucket belongs to one side (held vs mergeable lists differ): a side switch resets it to Automatic.
                  if (patch.side !== undefined && patch.side !== valuesFor(r).side) setBuckets((prev) => ({ ...prev, [r.id]: '' }));
                  patchValues(r, patch);
                }}
                bucket={buckets[r.id] ?? ''}
                onBucketChange={(value) => {
                  setBuckets((prev) => ({ ...prev, [r.id]: value }));
                  setIntents((prev) => ({ ...prev, [r.id]: value === '' ? undefined : r.emptyBuckets?.includes(Number(value)) ? 'start' : 'add' }));
                  // Only a concrete bucket answers the refusal; a switch back to Automatic leaves the mark as it is.
                  if (value === '') return;
                  setRefused((prev) => {
                    const next = { ...prev };
                    delete next[r.id];
                    return next;
                  });
                }}
                bucketRefused={refused[r.id] === true}
                onOpenSideBySide={() => setReviewId(r.id)}
                onConfirm={() => void act(r, 'confirm')}
                onReject={() => void act(r, 'reject')}
                busy={busyId === r.id}
              />
            ))}
          </tbody>
        </TableWrap>
      )}
      {decision?.stage === 'fee' && (
        <DefaultFeePrompt
          rate={costPercentText(decision.row.costPpm)}
          price={decision.values.price.trim()}
          shares={decision.values.shares.trim()}
          fee={autoFeeUsd(decision.values.shares, decision.values.price, decision.row.costPpm)}
          onUse={() => acceptDefaultFee(decision)}
          onBack={() => setDecision(null)}
        />
      )}
      {decision?.stage === 'keep' && (
        <KeepImagePrompt
          action={decision.action}
          onDecide={(keep) => {
            setDecision(null);
            void submit(decision, keep);
          }}
          onDismiss={() => setDecision(null)}
        />
      )}
      {reviewing && (
        <PendingReviewDialog
          row={reviewing}
          values={valuesFor(reviewing)}
          onCancel={() => setReviewId(null)}
          onDone={(values) => {
            setValues(reviewing, values);
            setReviewId(null);
          }}
        />
      )}
    </div>
  );
}
