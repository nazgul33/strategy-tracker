import { type KeyboardEvent, useState } from 'react';
import type { DetectedDto, VisionReviewEntryDto, VisionReviewFillDto } from '../api.types';
import { useStamp } from '../displayZone';
import { centsUsd, isoDate, priceUsd } from '../format';
import { useT } from '../i18n';
import { ScreenshotLink } from './ScreenshotLink';
import { VisionSamplePopup } from './VisionSamplePopup';
import { Badge, Button, Card, ErrorNote, TableWrap, Td, Th } from './ui';

const FIELDS = ['side', 'shares', 'filledOn', 'price', 'fee'] as const satisfies readonly (keyof DetectedDto)[];
type Field = (typeof FIELDS)[number];
const FIELD_LABEL: Record<Field, string> = {
  side: 'pendingColSide',
  shares: 'pendingColQty',
  filledOn: 'pendingColDate',
  price: 'pendingColPrice',
  fee: 'pendingColFee',
};

// A rejected fill has no final values; every field of a confirmed one is compared. A field the
// read left empty counts as changed only for an edited fill: a fill that arrived with no date
// and was confirmed as it stands, and a fill decided before the read values were kept, are
// booked values that were never compared with anything. The fee is the other exception: the
// system derives it when vision read none, so a differing fee is a change only when the
// operator supplied one (`feeOverridden`). Checking `edited` instead would highlight the
// derived fee again whenever any other field was corrected. The date is the third: one typed over a
// read with no date is not a change (the shared "edited" rule), even in an edited fill.
function changedFields(fill: VisionReviewFillDto): ReadonlySet<Field> {
  if (!fill.final) return new Set();
  const { detected, final } = fill;
  return new Set(
    FIELDS.filter(
      (f) => detected[f] !== final[f] && (f !== 'fee' || fill.feeOverridden) && (f !== 'filledOn' || detected.filledOn !== null) && (detected[f] !== null || fill.edited),
    ),
  );
}

// Vision read no fee and the operator did not supply one: the booked fee is the derived one.
// Nothing is said when nothing at all was read (a fill decided before the read values were kept).
function feeWasDerived(fill: VisionReviewFillDto): boolean {
  const { detected } = fill;
  const nothingRead = FIELDS.every((f) => detected[f] === null);
  return fill.final !== null && !fill.feeOverridden && !nothingRead && detected.fee === null && fill.final.fee !== null;
}

function FillRows({ fill }: { fill: VisionReviewFillDto }) {
  const t = useT();
  const changed = changedFields(fill);
  const derivedFee = feeWasDerived(fill);

  const show = (field: Field, value: DetectedDto): string => {
    switch (field) {
      case 'side':
        return value.side === 'buy' ? t('orderSideBuy') : value.side === 'sell' ? t('orderSideSell') : '—';
      case 'shares':
        return value.shares === null ? '—' : String(value.shares);
      case 'filledOn':
        return isoDate(value.filledOn);
      case 'price':
        return priceUsd(value.price);
      case 'fee':
        return centsUsd(value.fee);
    }
  };

  const row = (kind: 'detected' | 'final', values: DetectedDto | null) => (
    <tr data-fill={fill.id} data-row={kind}>
      {kind === 'detected' && (
        <Td className="whitespace-nowrap font-medium" rowSpan={2}>
          <div>{t('correctionFill', { id: fill.id })}</div>
          <div className="mt-1 flex flex-wrap gap-1">
            <Badge tone={fill.outcome === 'rejected' ? 'danger' : 'success'}>
              {t(fill.outcome === 'rejected' ? 'pendingRejected' : 'pendingConfirmed')}
            </Badge>
            {fill.outcome === 'confirmed' && (
              <Badge tone={fill.edited ? 'warning' : 'neutral'}>
                {t(fill.edited ? 'visionReviewEdited' : 'visionReviewAsRead')}
              </Badge>
            )}
          </div>
        </Td>
      )}
      <th
        scope="row"
        className="whitespace-nowrap border-b border-border/60 py-1.5 pr-3 text-left align-top font-normal text-muted-foreground"
      >
        {t(kind === 'detected' ? 'visionReviewRowDetected' : 'visionReviewRowFinal')}
      </th>
      {FIELDS.map((field) => {
        const isChanged = changed.has(field);
        return (
          <Td key={field} className="whitespace-nowrap tabular-nums">
            <span
              data-field={field}
              data-changed={isChanged ? 'true' : undefined}
              className={`rounded px-1 py-0.5 ${isChanged ? 'bg-warning/15 font-semibold text-warning' : ''}`}
            >
              {values ? show(field, values) : '—'}
            </span>
            {isChanged && (
              <span role="img" aria-label={t('visionReviewChangedMark')} className="ml-1 select-none text-warning">
                ✎
              </span>
            )}
            {field === 'fee' && kind === 'final' && derivedFee && (
              <span data-auto-fee className="ml-1 text-xs text-muted-foreground">
                {t('visionReviewFeeAuto')}
              </span>
            )}
          </Td>
        );
      })}
    </tr>
  );

  return (
    <>
      {row('detected', fill.detected)}
      {row('final', fill.final)}
    </>
  );
}

// One kept screenshot: the image, and per fill what vision read against what
// was booked, with the fields the operator changed marked.
export function VisionReviewEntry({
  entry,
  runHref,
  onDelete,
  busy = false,
  deleteDisabled = false,
  error = null,
  onCancel,
  onSampleChanged,
}: {
  entry: VisionReviewEntryDto;
  runHref: string;
  onDelete: () => void;
  busy?: boolean;
  deleteDisabled?: boolean;
  error?: string | null;
  onCancel?: () => void;
  /** The test-sample popup changed the screenshot's picture or mark: the page reads its list again. */
  onSampleChanged?: () => void;
}) {
  const t = useT();
  const stamp = useStamp();
  const [armed, setArmed] = useState(false);
  const [refocusDelete, setRefocusDelete] = useState(false);
  const [sampleOpen, setSampleOpen] = useState(false);
  const arm = () => {
    setRefocusDelete(false);
    setArmed(true);
  };
  const cancel = () => {
    setRefocusDelete(true);
    setArmed(false);
    onCancel?.();
  };
  // The confirm is inline, not a Modal, so Escape is handled here; not while the delete is in flight.
  const escapeToCancel = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || busy) return;
    e.preventDefault();
    cancel();
  };
  return (
    <Card>
      <div data-capture={entry.captureId} className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold">{entry.ticker}</span>
          <a href={runHref} className="text-xs text-primary underline">
            {t('visionReviewRun', { id: entry.runId })}
          </a>
          <span className="text-xs tabular-nums text-muted-foreground">{stamp(entry.createdAt)}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{Math.max(1, Math.round(entry.byteLen / 1024))} KB</span>
          {!armed && (
            <div className="ml-auto flex gap-2">
              <Button onClick={() => setSampleOpen(true)}>{t('visionSampleUse')}</Button>
              <Button variant="danger" autoFocus={refocusDelete} onClick={arm}>
                {t('visionReviewDelete')}
              </Button>
            </div>
          )}
        </div>
        <div data-testid="call-info" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{t('visionReviewCall', { model: entry.model, version: entry.promptVersion })}</span>
          {entry.masked && <span data-testid="masked-note">{t('visionReviewMasked')}</span>}
          {entry.sampleMarked && (
            <span data-testid="sample-badge">
              <Badge tone="info">{t('visionReviewSample')}</Badge>
            </span>
          )}
        </div>
        {armed && (
          <div
            className="space-y-2 rounded border border-destructive/40 bg-destructive/10 px-3 py-2"
            onKeyDown={escapeToCancel}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-sm text-destructive">{t('visionReviewDeleteWarning')}</span>
              <div className="ml-auto flex gap-2">
                <Button autoFocus disabled={busy} onClick={cancel}>
                  {t('cancel')}
                </Button>
                <Button variant="danger" busy={busy} disabled={deleteDisabled} onClick={onDelete}>
                  {t('dialog.deleteConfirm')}
                </Button>
              </div>
            </div>
            {error && <ErrorNote message={error} />}
          </div>
        )}
        <div className="grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
          <div className="max-h-80 overflow-auto rounded border border-border bg-background">
            <ScreenshotLink captureId={entry.captureId} imgClassName="w-full" version={entry.byteLen} />
          </div>
          <TableWrap>
            <thead>
              <tr>
                <Th>{t('tabFills')}</Th>
                <Th>
                  <span className="sr-only">{t('visionReviewColSource')}</span>
                </Th>
                {FIELDS.map((f) => (
                  <Th key={f}>{t(FIELD_LABEL[f])}</Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entry.fills.map((fill) => (
                <FillRows key={fill.id} fill={fill} />
              ))}
            </tbody>
          </TableWrap>
        </div>
      </div>
      {sampleOpen && (
        <VisionSamplePopup captureId={entry.captureId} onClose={() => setSampleOpen(false)} onChanged={() => onSampleChanged?.()} />
      )}
    </Card>
  );
}
