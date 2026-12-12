// Infinite Buying simulation: the form (a ticker, a range, the settings of a run), the popup that gets the ticker's candles ready,
// and the stored simulations. The result of a simulation is its own page (#/ib/sim/:id).
import { useEffect, useState } from 'react';

import { ibSimApi, type IbSimApi, type IbSimBody } from '../api.ib.sim';
import { priceBarsApi, type PriceBarsApi } from '../api.pricebars';
import { useAsync, useDefaultCostText } from '../components/hooks';
import { IB_SETTINGS_FORM_START, IbSettingsFields, formStateOf, settingsTextOf } from '../components/ib/IbSettingsFields';
import { parseIbSettingsText } from '../components/ib/ibText';
import { IbSimPrepare } from '../components/ib/sim/IbSimPrepare';
import { SIM_TICKER_RE, simDefaults, simRangeError, simToday } from '../components/ib/sim/ibSimForm';
import { ibSimFailure } from '../components/ib/sim/ibSimErrors';
import { Button, Card, EmptyNote, ErrorNote, Field, Input, Modal, SectionTitle, Spinner, TableWrap, Td, Th } from '../components/ui';
import { useStamp } from '../displayZone';
import { centsUsd, costInputText, signedCentsUsd } from '../format';
import { errorText } from '../errortext';
import { isPercentText, percentTextToPpm } from '../gaps';
import { useT } from '../i18n';
import { toneFor } from '../viewmodels';
import type { BarReadyDto } from '../api.pricebars';

export interface IbSimPageProps {
  /** A stored simulation to start the form from (#/ib/sim?again=12). */
  again?: number;
  /** Injectable for tests; the real ones by default. */
  bars?: Pick<PriceBarsApi, 'ready' | 'collect'>;
  sims?: Pick<IbSimApi, 'list' | 'get' | 'dailyPrices' | 'run' | 'remove'>;
}

const TONE_CLASS = { positive: 'text-positive', negative: 'text-destructive', neutral: '' } as const;

export function IbSimPage({ again, bars = priceBarsApi, sims = ibSimApi }: IbSimPageProps) {
  const t = useT();
  const stamp = useStamp();
  const list = useAsync(() => sims.list(), []);
  const [ticker, setTicker] = useState('');
  const [range, setRange] = useState(() => simDefaults(simToday()));
  const [settings, setSettings] = useState(IB_SETTINGS_FORM_START);
  const [cost, setCost, costLoadFailed] = useDefaultCostText();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prepare, setPrepare] = useState<{ body: IbSimBody; ready: BarReadyDto } | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (again === undefined) return;
    let live = true;
    sims
      .get(again)
      .then((sim) => {
        const form = formStateOf(sim.settings);
        if (!live) return;
        setTicker(sim.ticker);
        setRange({ from: sim.from, to: sim.to });
        setSettings(form);
        setCost(costInputText(sim.costPpm));
      })
      .catch((err) => live && setError(ibSimFailure(t, err).text));
    return () => {
      live = false;
    };
  }, [again]);

  const fail = (key: string) => setError(t(key));

  const submit = async () => {
    if (busy) return;
    setError(null);
    const symbol = ticker.trim().toUpperCase();
    if (!SIM_TICKER_RE.test(symbol)) return fail('runInvalidTicker');
    const rangeKey = simRangeError(range.from, range.to, simToday());
    if (rangeKey !== null) return fail(rangeKey);
    const parsed = parseIbSettingsText(settingsTextOf(settings, symbol));
    if ('errorKey' in parsed) return fail(parsed.errorKey);
    if (!isPercentText(cost.trim(), 3)) return fail('runInvalidCostPpm');
    const body: IbSimBody = { ticker: symbol, from: range.from, to: range.to, ...parsed.settings, costPpm: percentTextToPpm(cost.trim(), 3) };

    setBusy(true);
    try {
      const ready = await bars.ready(symbol);
      if (ready.held) return setError(t('ib.sim.err.ticker-held'));
      if (ready.bars30m === 'needed' || ready.bars1h === 'needed') return setPrepare({ body, ready });
      await sims.dailyPrices({ ticker: symbol, from: range.from, to: range.to });
      const { id } = await sims.run(body);
      window.location.hash = `#/ib/sim/${id}`;
    } catch (err) {
      setError(ibSimFailure(t, err).text);
    } finally {
      setBusy(false);
    }
  };

  const closePrepare = (running: Promise<unknown> | null) => {
    setPrepare(null);
    void (running ?? Promise.resolve()).then(() => list.reload());
  };

  const confirmDelete = async (id: number) => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await sims.remove(id);
    } catch (err) {
      setDeleteError(errorText(err, t));
    }
    setDeleteBusy(false);
    setDeleting(null);
    await list.reload();
  };

  const stored = list.data ?? [];
  return (
    <div className="space-y-4" data-testid="ib-sim-page">
      <h1 className="text-xl font-semibold">{t('ib.sim.title')}</h1>

      <Card>
        <div className="max-w-3xl space-y-3">
          {error !== null && <ErrorNote message={error} />}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('runTicker')}>
              <Input
                data-testid="ibSimTicker"
                value={ticker}
                onChange={(e) => setTicker(e.target.value.toUpperCase())}
                maxLength={10}
                placeholder="TQQQ"
                dir="ltr"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('ib.sim.from')}>
                <Input data-testid="ibSimFrom" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
              </Field>
              <Field label={t('ib.sim.to')}>
                <Input data-testid="ibSimTo" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
              </Field>
            </div>
            <IbSettingsFields
              ticker={ticker}
              value={settings}
              onChange={setSettings}
              cost={cost}
              onCost={setCost}
              costLoadFailed={costLoadFailed}
            />
          </div>
          <Button variant="primary" busy={busy} data-testid="ibSimRun" onClick={() => void submit()}>
            {t('ib.sim.run')}
          </Button>
        </div>
      </Card>

      <Card>
        <SectionTitle>{t('ib.sim.listTitle')}</SectionTitle>
        {deleteError !== null && <ErrorNote message={deleteError} />}
        {list.loading ? (
          <Spinner />
        ) : list.error ? (
          <div className="flex items-center gap-3">
            <ErrorNote message={list.error} />
            <Button onClick={() => void list.reload()}>{t('retry')}</Button>
          </div>
        ) : stored.length === 0 ? (
          <EmptyNote>{t('ib.sim.empty')}</EmptyNote>
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <Th>{t('ib.sim.col.id')}</Th>
                <Th>{t('ib.sim.col.ticker')}</Th>
                <Th>{t('ib.sim.col.range')}</Th>
                <Th className="text-right">{t('ib.sim.col.pool')}</Th>
                <Th className="text-right">{t('ib.sim.col.result')}</Th>
                <Th>{t('ib.sim.col.created')}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {stored.map((sim) => (
                <tr key={sim.id} data-testid={`ibSimRow-${sim.id}`} className="hover:bg-muted/50">
                  <Td className="tabular-nums">
                    <a href={`#/ib/sim/${sim.id}`} className="font-medium text-primary hover:underline">
                      #{sim.id}
                    </a>
                  </Td>
                  <Td className="font-mono">{sim.ticker}</Td>
                  <Td className="whitespace-nowrap tabular-nums">
                    {sim.from} → {sim.to}
                  </Td>
                  <Td className="text-right tabular-nums">{centsUsd(sim.poolCents)}</Td>
                  <Td className={`text-right tabular-nums ${TONE_CLASS[toneFor(sim.resultCents)]}`}>{signedCentsUsd(sim.resultCents)}</Td>
                  <Td className="whitespace-nowrap tabular-nums text-muted-foreground">{stamp(sim.createdAt)}</Td>
                  <Td className="text-right">
                    <Button data-testid={`ibSimDelete-${sim.id}`} onClick={() => setDeleting(sim.id)}>
                      {t('ib.sim.delete')}
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {prepare !== null && (
        <IbSimPrepare
          body={prepare.body}
          ready={prepare.ready}
          bars={bars}
          sims={sims}
          onDone={(id) => {
            window.location.hash = `#/ib/sim/${id}`;
          }}
          onClose={closePrepare}
        />
      )}

      {deleting !== null && (
        <Modal title={t('ib.sim.delete')} dismissible={!deleteBusy} onClose={() => setDeleting(null)}>
          <p className="text-sm">{t('ib.sim.deleteAsk', { id: deleting })}</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button disabled={deleteBusy} onClick={() => setDeleting(null)}>
              {t('cancel')}
            </Button>
            <Button variant="danger" busy={deleteBusy} data-testid="ibSimDeleteConfirm" onClick={() => void confirmDelete(deleting)}>
              {t('ib.sim.delete')}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
