import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { VisionTestDto, VisionTestInput } from '../api.types';
import { errorText } from '../errortext';
import { useT } from '../i18n';
import { Button, ErrorNote } from './ui';

const FAILURE_KEYS = {
  http: 'upload.badExtractHttp',
  incompatible: 'upload.badExtractIncompatible',
  timeout: 'settingsTestTimeout',
  'not-configured': 'settingsTestNotConfigured',
} as const;

/** "Test connection": one probe call with the values typed on the page, saved or not. `input` holds only the fields that differ from the saved ones; `modelName` names the model tried when the server echoes none. */
export function VisionTest({ input, modelName, disabled }: { input: VisionTestInput; modelName: string; disabled?: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VisionTestDto | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // an answer is about the values it was asked with
  const seq = useRef(0);
  const typed = JSON.stringify(input);
  useEffect(() => {
    seq.current += 1;
    setResult(null);
    setFailure(null);
  }, [typed]);

  async function run() {
    const mine = ++seq.current;
    setBusy(true);
    setResult(null);
    setFailure(null);
    try {
      const answer = await api.testVision(input);
      if (seq.current === mine) setResult(answer);
    } catch (err) {
      if (seq.current === mine) setFailure(errorText(err, t, 'settingsErr'));
    } finally {
      setBusy(false);
    }
  }

  let shown: React.ReactNode = null;
  if (result?.ok === true) {
    shown = (
      <div className="rounded-lg border border-good/30 bg-good/10 px-4 py-2 text-good">
        {t('settingsTestOk', { model: result.model ?? modelName, ms: result.ms })}
      </div>
    );
  } else if (result !== null && !result.ok) {
    const lines = [t(FAILURE_KEYS[result.reason])];
    if (result.reason === 'http' || result.reason === 'incompatible') lines.push(t('upload.visionOriginalError', { detail: result.detail }));
    shown = <ErrorNote message={lines.join('\n')} />;
  } else if (failure !== null) {
    shown = <ErrorNote message={failure} />;
  }

  return (
    <div className="mt-2">
      <Button type="button" data-testid="testVision" busy={busy} disabled={disabled} onClick={run}>{t('settingsTestConnection')}</Button>
      {shown && <div data-testid="visionTestResult" className="mt-2 text-sm">{shown}</div>}
    </div>
  );
}
