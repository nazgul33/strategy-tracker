import { useState } from 'react';
import { priceBarsApi, type PriceBarTickerDto } from '../api.pricebars';
import { errorText } from '../errortext';
import { nyDate } from '../format';
import { useT } from '../i18n';
import { factorText, holdHint } from '../pricebarhold';
import { Button, ErrorNote, Modal, Td } from './ui';

const LINE = 'mt-1 text-xs text-muted-foreground';

/** The state cell of a ticker: the state, why a ticker that is behind or has no candle is so, and for a held one the hold's figures and the button that starts it again. */
export function PriceBarStateCell({ row, onRestart }: { row: PriceBarTickerDto; onRestart: (ticker: string) => void }) {
  const t = useT();
  const why = !row.why || (row.state !== 'behind' && row.state !== 'no-candles')
    ? null
    : row.why === 'nothing-new' && row.state === 'no-candles' ? 'nothing-usable' : row.why;
  const held = row.state === 'terms-changed';
  const hold = held ? row.hold ?? null : null;
  const figures = hold !== null && hold.compared !== null && hold.differed !== null && hold.factorPpm !== null
    ? { compared: hold.compared, differed: hold.differed, factorPpm: hold.factorPpm }
    : null;
  const hint = figures === null ? null : holdHint(figures.factorPpm);
  return (
    <Td>
      {t(`settings.bars.state.${row.state}`)}
      {why !== null && <p data-bars-why className={LINE}>{t(`settings.bars.why.${why}`)}</p>}
      {hold !== null && (
        <p data-bars-hold className={LINE}>
          {figures === null
            ? t('settings.bars.holdOld', { date: nyDate(hold.since) })
            : t('settings.bars.hold', { date: nyDate(hold.since), differed: figures.differed, compared: figures.compared, factor: factorText(figures.factorPpm) })}
        </p>
      )}
      {hint !== null && (
        <p data-bars-hint className={LINE}>
          {t(hint.kind === 'split' ? 'settings.bars.holdSplit' : 'settings.bars.holdReverse', { n: hint.n })}
        </p>
      )}
      {held && (
        <div className="mt-2">
          <Button data-bars-restart onClick={() => onRestart(row.ticker)}>{t('settings.bars.restart')}</Button>
        </div>
      )}
    </Td>
  );
}

/** Asks before a held ticker's candles are deleted. Both buttons are off while the request runs; a failure stays in the dialog. */
export function PriceBarRestartDialog({ ticker, onClose, onDone }: { ticker: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await priceBarsApi.restart(ticker);
    } catch (err) {
      setError(errorText(err, t));
      setBusy(false);
      return;
    }
    onClose();
    onDone();
  };

  return (
    <Modal title={t('settings.bars.restartTitle', { ticker })} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
      <div className="space-y-3">
        {error !== null && <ErrorNote message={error} />}
        <p className="text-sm text-muted-foreground">{t('settings.bars.restartBody', { ticker })}</p>
        <div className="flex justify-end gap-2">
          <Button data-bars-restart-cancel onClick={onClose} disabled={busy}>{t('cancel')}</Button>
          <Button data-bars-restart-confirm variant="danger" busy={busy} onClick={() => void confirm()}>{t('settings.bars.restartConfirm')}</Button>
        </div>
      </div>
    </Modal>
  );
}
