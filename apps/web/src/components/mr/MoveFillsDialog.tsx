import { useMemo, useState } from 'react';
import { api, type BucketDto, type FillDto, type MoveFillsResult } from '../../api';
import { moveErrorText } from '../../errortext';
import { centsUsd, isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { Button, Field, Modal, Select, TableWrap, Td, Th } from '../ui';

/** What the parent gets after a move: the server's answer and the 0-based buckets the fills left and went to. */
export type MovedFills = MoveFillsResult & { from: number; to: number };

export interface MoveFillsDialogProps {
  runId: number;
  /** The run's fills (every bucket); the dialog lists the chosen bucket's. */
  fills: FillDto[];
  buckets: BucketDto[];
  /** 0-based source bucket, and the fill to tick, when opened from a fill row. */
  initialBucket?: number;
  initialFillId?: number;
  onClose: () => void;
  /** Called once the server moved the fills; the parent closes the dialog. */
  onMoved: (moved: MovedFills) => void;
}

const oldestFirst = (a: FillDto, b: FillDto) => (a.filledOn < b.filledOn ? -1 : a.filledOn > b.filledOn ? 1 : a.id - b.id);

// Move fills (Modal): pick the bucket the fills sit in wrongly (A), tick them, pick the bucket they belong to (B).
// Books only: the server re-points the fills and replays the history, orders are never touched.
export function MrMoveFillsDialog({ runId, fills, buckets, initialBucket, initialFillId, onClose, onMoved }: MoveFillsDialogProps) {
  const t = useT();
  const [from, setFrom] = useState(initialBucket === undefined ? '' : String(initialBucket));
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set(initialFillId === undefined ? [] : [initialFillId]));
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bucketText = (index: number): string => {
    const b = buckets.find((x) => x.index === index);
    const head = t('bucketLabel', { n: index + 1 });
    if (!b) return head;
    if (b.state === 'empty') return `${head} · ${t('bucketEmpty')}`;
    const held = `${head} · ${t('bucketShares', { shares: b.shares })}`;
    return b.state === 'force_sell' ? `${held} · ${t('bucketForceSell')}` : held;
  };

  const sources = useMemo(() => [...new Set(fills.map((f) => f.bucketIdx))].sort((a, b) => a - b), [fills]);
  const rows = useMemo(
    () => (from === '' ? [] : fills.filter((f) => f.bucketIdx === Number(from)).sort(oldestFirst)),
    [fills, from],
  );
  const ready = ticked.size > 0 && to !== '' && !busy;

  const pickFrom = (value: string) => {
    setFrom(value);
    setTicked(new Set());
    if (to === value) setTo('');
    setError(null);
  };

  const toggle = (id: number) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    setTicked(next);
  };

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const body = { fillIds: rows.filter((f) => ticked.has(f.id)).map((f) => f.id), toBucket: Number(to) };
      const res = await api.moveFills(runId, body);
      onMoved({ ...res, from: Number(from), to: Number(to) });
    } catch (err) {
      setError(moveErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('move.title')} onClose={onClose} closeOnEscape={false}>
      <div className="space-y-3">
        <Field label={t('move.from')}>
          <Select data-testid="moveFrom" value={from} onChange={(e) => pickFrom(e.target.value)}>
            <option value="">{t('move.choose')}</option>
            {sources.map((i) => (
              <option key={i} value={String(i)}>
                {bucketText(i)}
              </option>
            ))}
          </Select>
        </Field>
        {from !== '' && (
          <div data-testid="moveFills">
            <div className="mb-1 text-xs text-muted-foreground">{t('move.fills')}</div>
            <TableWrap>
              <thead>
                <tr>
                  <Th />
                  <Th>{t('fillColFilled')}</Th>
                  <Th>{t('fillColSide')}</Th>
                  <Th className="text-right">{t('fillColQty')}</Th>
                  <Th className="text-right">{t('fillColPrice')}</Th>
                  <Th className="text-right">{t('fillColFee')}</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => (
                  <tr key={f.id} data-testid={`moveRow-${f.id}`}>
                    <Td>
                      <input
                        type="checkbox"
                        data-testid={`moveTick-${f.id}`}
                        aria-label={`${isoDate(f.filledOn)} ${t(f.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')} ${f.shares}`}
                        checked={ticked.has(f.id)}
                        onChange={() => toggle(f.id)}
                      />
                    </Td>
                    <Td className="whitespace-nowrap tabular-nums">{isoDate(f.filledOn)}</Td>
                    <Td>{t(f.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Td>
                    <Td className="text-right tabular-nums">{f.shares}</Td>
                    <Td className="text-right tabular-nums">{priceUsd(f.price)}</Td>
                    <Td className="text-right tabular-nums">{centsUsd(f.fee)}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </div>
        )}
        <Field label={t('move.to')}>
          <Select data-testid="moveTo" value={to} disabled={from === ''} onChange={(e) => setTo(e.target.value)}>
            <option value="">{t('move.choose')}</option>
            {from !== '' &&
              buckets
                .filter((b) => b.index !== Number(from))
                .map((b) => (
                  <option key={b.index} value={String(b.index)}>
                    {bucketText(b.index)}
                  </option>
                ))}
          </Select>
        </Field>
        <p className="text-xs text-muted-foreground">{t('move.note')}</p>
        {error !== null && (
          <p data-testid="error" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3">
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" data-testid="moveSubmit" busy={busy} disabled={!ready && !busy} onClick={() => void submit()}>
            {t('move.submit')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
