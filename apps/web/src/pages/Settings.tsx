import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../api';
import { useAsync } from '../components/hooks';
import { PriceBarsStatus } from '../components/PriceBarsStatus';
import { Button, ErrorNote, Field, Input, SectionTitle, Select, Spinner, Textarea } from '../components/ui';
import { errorText } from '../errortext';
import { useT } from '../i18n';

export function SettingsPage() {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.getSettings(), []);

  const [visionBaseUrl, setVisionBaseUrl] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [visionApiKey, setVisionApiKey] = useState('');
  const [visionTimeoutSec, setVisionTimeoutSec] = useState('');
  const [digestLang, setDigestLang] = useState('en');
  const [barTickers, setBarTickers] = useState('');
  const [barsRefresh, setBarsRefresh] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data) return;
    setVisionBaseUrl(data.visionBaseUrl);
    setVisionModel(data.visionModel);
    setVisionTimeoutSec(String(data.visionTimeoutSec));
    setDigestLang(data.digestLang);
    setBarTickers(data.barTickers.join(', '));
  }, [data]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    setBusy(true);
    setNotice(null);
    setSaveError(null);
    try {
      const changes = {
        ...(visionBaseUrl !== data.visionBaseUrl ? { visionBaseUrl } : {}),
        ...(visionModel !== data.visionModel ? { visionModel } : {}),
        ...(visionTimeoutSec !== String(data.visionTimeoutSec)
          ? { visionTimeoutSec: Number(visionTimeoutSec) }
          : {}),
        ...(digestLang !== data.digestLang ? { digestLang } : {}),
        ...(barTickers !== data.barTickers.join(', ') ? { barTickers } : {}),
        ...(visionApiKey ? { visionApiKey } : {}),
      };
      if (Object.keys(changes).length > 0) {
        await api.saveSettings(changes);
        setVisionApiKey('');
        reload();
        setBarsRefresh((n) => n + 1);
      }
      setNotice(t('settingsSaved'));
    } catch (err) {
      setSaveError(err instanceof ApiError && err.code === 'invalid barTickers' ? t('settings.barTickersInvalid') : errorText(err, t, 'settingsErr'));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorNote message={error} />;

  return (
    <div>
      <SectionTitle>{t('settingsTitle')}</SectionTitle>
      <form onSubmit={onSubmit} noValidate className="max-w-lg space-y-4">
        <Field label={t('settingsVisionBaseUrl')}>
          <Input data-testid="visionBaseUrl" value={visionBaseUrl} onChange={(e) => setVisionBaseUrl(e.target.value)} placeholder="http://host:8000" />
        </Field>
        <Field label={t('settingsVisionModel')}>
          <Input data-testid="visionModel" value={visionModel} onChange={(e) => setVisionModel(e.target.value)} placeholder="Qwen3.8-Flash-Next UD-Q3_K_XL(rtx4090)" />
        </Field>
        <Field label={t('settingsVisionApiKey')}>
          <Input type="password" data-testid="visionApiKey" value={visionApiKey} onChange={(e) => setVisionApiKey(e.target.value)} placeholder={data?.hasVisionApiKey ? t('settingsVisionApiKeySet') : ''} autoComplete="off" />
        </Field>
        <Field label={t('settingsVisionTimeout')} hint={t('settingsVisionTimeoutHint')}>
          <Input
            type="number"
            data-testid="visionTimeoutSec"
            min={5}
            max={240}
            step={1}
            value={visionTimeoutSec}
            onChange={(e) => setVisionTimeoutSec(e.target.value)}
          />
        </Field>
        <Field label={t('settingsDigestLang')}>
          <Select data-testid="digestLang" value={digestLang} onChange={(e) => setDigestLang(e.target.value)}>
            <option value="en">{t('langEn')}</option>
            <option value="ko">{t('langKo')}</option>
          </Select>
        </Field>
        <Field label={t('settings.barTickers')} hint={t('settings.barTickersHint')}>
          <Textarea data-testid="barTickers" rows={2} value={barTickers} onChange={(e) => setBarTickers(e.target.value)} placeholder="TQQQ, SOXL" autoComplete="off" />
        </Field>
        {notice && (
          <div className="rounded-lg border border-good/30 bg-good/10 px-4 py-2 text-sm text-good">{notice}</div>
        )}
        {saveError && <ErrorNote message={saveError} />}
        <Button type="submit" variant="primary" busy={busy}>{t('settingsSave')}</Button>
      </form>
      <div className="mt-6">
        <PriceBarsStatus refresh={barsRefresh} />
      </div>
    </div>
  );
}
