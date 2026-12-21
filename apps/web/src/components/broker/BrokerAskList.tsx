// The routing asks of an account run's Broker panel: a filled order of the owner's that several runs could own, with "This run" and
// "Personal" (no run). One answer is sent at a time, and the first answer wins, here or on Telegram.
import { useRef, useState } from 'react';

import { ApiError } from '../../api';
import { runBrokerApi } from '../../api.runBroker';
import type { BrokerAskDto } from '../../api.runBroker.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { Button, ErrorNote } from '../ui';
import { askLine } from './brokerPanelText';

type To = 'run' | 'personal';

/**
 * `onChanged` says the page is to be read again: after an answer (the fills now wait in the run's Pending, or belong to no run) and after a
 * refusal that says the ask moved on (409 `route-stale`, 404). The buttons stay off until it resolves. An answered ask leaves the list at
 * once; the words of the last press (a refusal, "Already answered.") stay until the next press, also when no ask is left.
 */
export function BrokerAskList({ runId, asks, onChanged }: { runId: number; asks: BrokerAskDto[]; onChanged: () => void | Promise<unknown> }) {
  const t = useT();
  const [busy, setBusy] = useState<{ orderId: number; to: To } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answeredBefore, setAnsweredBefore] = useState(false);
  const [answered, setAnswered] = useState<ReadonlySet<number>>(new Set());
  const running = useRef(false);

  const send = async (orderId: number, to: To) => {
    if (running.current) return;
    running.current = true;
    setBusy({ orderId, to });
    setError(null);
    setAnsweredBefore(false);
    try {
      const res = await runBrokerApi.answer(runId, orderId, to);
      setAnswered((before) => new Set(before).add(orderId));
      setAnsweredBefore(res.answered === 'before');
      await onChanged();
    } catch (err) {
      setError(errorText(err, t, 'broker.err'));
      if (err instanceof ApiError && (err.status === 409 || err.status === 404)) await onChanged();
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const waiting = asks.filter((ask) => !answered.has(ask.orderId));
  const words = (
    <>
      {error !== null && <ErrorNote message={error} />}
      {answeredBefore && (
        <p data-testid="brokerAskNote" role="status" className="text-sm text-muted-foreground">
          {t('broker.panel.answeredBefore')}
        </p>
      )}
    </>
  );

  if (waiting.length === 0) return error === null && !answeredBefore ? null : <div data-testid="brokerAsks">{words}</div>;

  return (
    <section data-testid="brokerAsks" aria-busy={busy !== null} className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
      <h3 className="text-sm font-semibold text-warning">{t('broker.panel.asks')}</h3>
      <ul className="space-y-2">
        {waiting.map((ask) => {
          const busyWith = busy?.orderId === ask.orderId ? busy.to : null;
          return (
            <li key={ask.orderId} data-testid={`brokerAsk-${ask.orderId}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span data-line className="min-w-0 text-sm tabular-nums">
                {askLine(ask, t)}
              </span>
              <span className="flex shrink-0 gap-2">
                <Button
                  data-testid={`brokerAskRun-${ask.orderId}`}
                  variant="primary"
                  busy={busyWith === 'run'}
                  disabled={busy !== null}
                  onClick={() => void send(ask.orderId, 'run')}
                >
                  {t('broker.panel.askThisRun')}
                </Button>
                <Button
                  data-testid={`brokerAskPersonal-${ask.orderId}`}
                  busy={busyWith === 'personal'}
                  disabled={busy !== null}
                  onClick={() => void send(ask.orderId, 'personal')}
                >
                  {t('broker.panel.askPersonal')}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {words}
    </section>
  );
}
