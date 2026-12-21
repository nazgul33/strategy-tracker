// "New IB run" dialog: the pool, the split count and the shaping settings of an Infinite Buying run.
import { useState } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import { errorText } from '../../errortext';
import { isPercentText, percentTextToPpm } from '../../gaps';
import { useT } from '../../i18n';
import { BrokerField, useBrokerChoices } from '../forms/BrokerField';
import { brokerAccountIdOf } from '../forms/brokerChoice';
import { useDefaultCostText } from '../hooks';
import { Button, Field, Input } from '../ui';
import { IB_SETTINGS_FORM_START, IbSettingsFields, settingsTextOf } from './IbSettingsFields';
import { IB_MAX_NAME, IB_TICKER_RE, parseIbSettingsText } from './ibText';

export function IbCreateForm({
  onCreated,
  onCancel,
  onRunCreated,
}: {
  onCreated: (id: number) => void;
  onCancel: () => void;
  /** Called once the server has created the run, before the dialog is closed. */
  onRunCreated?: (id: number) => void;
}) {
  const t = useT();
  const broker = useBrokerChoices();
  const [name, setName] = useState('');
  const [ticker, setTicker] = useState('');
  const [settings, setSettings] = useState(IB_SETTINGS_FORM_START);
  const [cost, setCost, costLoadFailed] = useDefaultCostText();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createdId, setCreatedId] = useState<number | null>(null);

  const fail = (key: string) => {
    setError(t(key));
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    const brokerAccountId = brokerAccountIdOf(broker.choice);
    if (brokerAccountId === 'missing') return fail('broker.field.required');
    if (name.trim().length > IB_MAX_NAME) return fail('ib.invalidName');
    if (!IB_TICKER_RE.test(ticker.trim())) return fail('runInvalidTicker');
    const parsed = parseIbSettingsText(settingsTextOf(settings, ticker));
    if ('errorKey' in parsed) return fail(parsed.errorKey);
    if (!isPercentText(cost.trim(), 3)) return fail('runInvalidCostPpm');

    setBusy(true);
    try {
      const res = await ibApi.createRun({
        name: name.trim() === '' ? ticker.trim().toUpperCase() : name.trim(),
        ticker: ticker.trim().toUpperCase(),
        ...parsed.settings,
        costPpm: percentTextToPpm(cost.trim(), 3),
        brokerAccountId,
      });
      setCreatedId(res.id);
      onRunCreated?.(res.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'broker-account-unknown') broker.forget();
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  if (createdId !== null) {
    return (
      <div className="space-y-4">
        <div role="status" className="rounded border border-positive/40 bg-positive/10 px-3 py-2 text-sm text-positive">
          {t('ib.created', { id: createdId })}{' '}
          <a href={`#/ib/${createdId}`} className="font-medium underline" onClick={() => onCreated(createdId)}>
            #{createdId}
          </a>
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>{t('cancel')}</Button>
          <Button variant="primary" onClick={() => onCreated(createdId)}>
            {t('ib.runsTitle')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error !== null && (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <BrokerField accounts={broker.accounts} choice={broker.choice} onChange={broker.setChoice} loading={broker.loading} />
        <Field label={t('runName')}>
          <Input data-testid="ibNameInput" value={name} onChange={(e) => setName(e.target.value)} autoFocus data-autofocus />
        </Field>
        <Field label={t('runTicker')}>
          <Input
            data-testid="ibTickerInput"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            placeholder="TQQQ"
          />
        </Field>
        <IbSettingsFields ticker={ticker} value={settings} onChange={setSettings} cost={cost} onCost={setCost} costLoadFailed={costLoadFailed} />
      </div>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button variant="primary" busy={busy} onClick={() => void submit()}>
          {t('create')}
        </Button>
      </div>
    </div>
  );
}
