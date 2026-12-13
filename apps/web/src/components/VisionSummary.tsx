import { useState } from 'react';
import type { VisionEditedField, VisionFailedOutcome, VisionFiguresDto, VisionPeriod, VisionSummaryDto } from '../api.types';
import { useT } from '../i18n';
import { visionReviewErrorText } from '../visionreviewerrors';
import { useAsync } from './hooks';
import { Card, ErrorNote, Spinner, Stat, TableWrap, Td, Th } from './ui';

const PERIODS: ReadonlyArray<{ id: VisionPeriod; label: string }> = [
  { id: '7', label: 'visionSummaryPeriod7' },
  { id: '30', label: 'visionSummaryPeriod30' },
  { id: '90', label: 'visionSummaryPeriod90' },
  { id: 'all', label: 'visionSummaryPeriodAll' },
];

const FAILED: readonly VisionFailedOutcome[] = ['empty', 'unparseable', 'incompatible', 'http', 'timeout'];
const EDITED: readonly VisionEditedField[] = ['side', 'shares', 'price', 'date', 'fee', 'orderPrice'];
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((n, v) => n + v, 0);

function Figures({ s }: { s: VisionSummaryDto }) {
  const t = useT();
  const item = (name: string, label: string, value: number, sub?: string) => (
    <div data-stat={name} key={name}>
      <Stat label={t(label)} value={<span data-value>{value}</span>} sub={sub} />
    </div>
  );
  const conflicts = s.conflicts.applied + s.conflicts.dismissed;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {item('calls', 'visionSummaryCalls', s.calls, s.notConfigured > 0 ? t('visionSummaryNotConfigured', { count: s.notConfigured }) : undefined)}
      {item('failed', 'visionSummaryFailed', sum(s.failed), t('visionSummaryFailedBy', s.failed))}
      {item('invalid', 'visionSummaryInvalid', s.invalid)}
      {item('fills', 'visionSummaryFills', s.fills)}
      {item('rows', 'visionSummaryRows', s.rows)}
      {item('bookedAsRead', 'visionSummaryAsRead', s.bookedAsRead)}
      {item('bookedEdited', 'visionSummaryEdited', s.bookedEdited, t('visionSummaryEditedBy', s.editedBy))}
      {item('rejected', 'visionSummaryRejected', s.rejected, t('visionSummaryRejectedHint'))}
      {conflicts > 0 && item('conflicts', 'visionSummaryConflicts', conflicts, t('visionSummaryConflictsSub', s.conflicts))}
      {item('setAside', 'visionSummarySetAside', s.setAside)}
      {item('duplicates', 'visionSummaryDuplicates', s.duplicates)}
      {item('reads', 'visionSummaryReads', s.reads, t('visionSummaryReadsHint'))}
      {item('open', 'visionSummaryOpen', s.open, t('visionSummaryOpenHint'))}
      {item('dateNotRead', 'visionSummaryDateNotRead', s.dateNotRead, t('visionSummaryOfReads', { count: s.reads }))}
      {item('feeNotRead', 'visionSummaryFeeNotRead', s.feeNotRead, t('visionSummaryOfReads', { count: s.reads }))}
    </div>
  );
}

// Of the fills booked (as read or edited), how many the owner changed: the misread rate. Nothing booked, no rate.
function EditedRate({ s }: { s: VisionSummaryDto }) {
  const t = useT();
  const booked = s.bookedAsRead + s.bookedEdited;
  if (booked === 0) return null;
  return (
    <p data-testid="edited-rate" className="text-sm">
      {t('visionSummaryEditedRate', { edited: s.bookedEdited, booked, percent: Math.round((s.bookedEdited / booked) * 100) })}
    </p>
  );
}

function ByVersion({ rows }: { rows: VisionSummaryDto['byVersion'] }) {
  const t = useT();
  const cols: Array<[string, (f: VisionFiguresDto) => number]> = [
    ['visionSummaryCalls', (f) => f.calls],
    ['visionSummaryFailed', (f) => sum(f.failed)],
    ['visionSummaryFills', (f) => f.fills],
    ['visionSummaryAsRead', (f) => f.bookedAsRead],
    ['visionSummaryEdited', (f) => f.bookedEdited],
    ['visionSummaryRejected', (f) => f.rejected],
  ];
  return (
    <div data-testid="by-version" className="space-y-1">
      <div className="text-sm font-medium">{t('visionSummaryByVersion')}</div>
      <TableWrap>
        <thead>
          <tr>
            <Th>{t('visionSummaryModel')}</Th>
            <Th>{t('visionSummaryPrompt')}</Th>
            {cols.map(([label]) => (
              <Th key={label}>{t(label)}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.model}/${r.promptVersion}`}>
              <Td>{r.model}</Td>
              <Td className="font-mono text-xs">{r.promptVersion}</Td>
              {cols.map(([label, of]) => (
                <Td key={label} className="tabular-nums">{of(r)}</Td>
              ))}
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </div>
  );
}

// The accuracy summary of the Vision review page: the counts of one period and, when more than one model and prompt appear, the same split by version.
// The answer carries the period it was fetched for, and figures show only under that period's button (a pick shows the spinner until its answer is in, a failed
// request shows no figures). `reloadKey` changes when the page reloads, so the summary is read again with the list.
export function VisionSummary({ load, reloadKey = 0 }: { load: (period: VisionPeriod) => Promise<VisionSummaryDto>; reloadKey?: number }) {
  const t = useT();
  const [period, setPeriod] = useState<VisionPeriod>('30');
  const { data, error, failure } = useAsync(async () => ({ period, summary: await load(period) }), [period, reloadKey]);
  const figures = error === undefined && data?.period === period ? data.summary : undefined;
  return (
    <Card>
      <div data-testid="vision-summary" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-base font-semibold">{t('visionSummaryTitle')}</h2>
          <div role="group" aria-label={t('visionSummaryPeriod')} className="flex gap-1">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-period={p.id}
                aria-pressed={period === p.id}
                onClick={() => setPeriod(p.id)}
                className={`rounded border px-2 py-1 text-xs ${period === p.id ? 'border-primary bg-primary/10 font-semibold' : 'border-border text-muted-foreground'}`}
              >
                {t(p.label)}
              </button>
            ))}
          </div>
        </div>
        {error !== undefined && <ErrorNote message={visionReviewErrorText(failure, t)} />}
        {error === undefined && figures === undefined && <Spinner />}
        {figures && (
          <>
            <Figures s={figures} />
            <EditedRate s={figures} />
            <p data-testid="mask-line" className="text-xs text-muted-foreground">
              {t('visionSummaryMask', figures.mask)}
            </p>
            {figures.byVersion.length > 1 && <ByVersion rows={figures.byVersion} />}
          </>
        )}
      </div>
    </Card>
  );
}
