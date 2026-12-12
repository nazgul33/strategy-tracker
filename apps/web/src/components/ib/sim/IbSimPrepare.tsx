// The popup that gets a ticker ready for a simulation: its candles, one request per line, then the daily prices and the run itself.
// A step that is stored already is skipped; a failed step stops the run and can be tried again from there.
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '../../../api.call';
import { ibSimApi, type IbSimApi, type IbSimBody } from '../../../api.ib.sim';
import { priceBarsApi, type BarReadyDto, type PriceBarsApi } from '../../../api.pricebars';
import type { Translate } from '../../../errortext';
import { useT } from '../../../i18n';
import { Button, Modal } from '../../ui';
import { ibSimFailure, type IbSimStep } from './ibSimErrors';

const STEPS: IbSimStep[] = ['30m', '1h', 'daily', 'sim'];

type Line =
  | { state: 'wait' }
  | { state: 'running' }
  | { state: 'done'; count?: number; already?: boolean }
  | { state: 'failed'; text: string; retry: boolean };

export interface IbSimPrepareProps {
  body: IbSimBody;
  ready: BarReadyDto;
  onDone: (id: number) => void;
  /** Cancel or Close; `running` is the request still under way, if any (the page reads its list again once it ends). */
  onClose: (running: Promise<unknown> | null) => void;
  /** Injectable for tests; the real ones by default. */
  bars?: Pick<PriceBarsApi, 'collect'>;
  sims?: Pick<IbSimApi, 'dailyPrices' | 'run'>;
}

const initialLines = (ready: BarReadyDto, t: Translate): Line[] => {
  const lines: Line[] = [
    ready.bars30m === 'done' ? { state: 'done', already: true } : { state: 'wait' },
    ready.bars1h === 'done' ? { state: 'done', already: true } : { state: 'wait' },
    { state: 'wait' },
    { state: 'wait' },
  ];
  // A held ticker's candles cannot be collected: the first line that would need a request says why, and nothing is requested.
  const first = lines.findIndex((l) => l.state !== 'done');
  if (ready.held && first >= 0) lines[first] = { state: 'failed', ...ibSimFailure(t, new ApiError(409, 'ticker-held')) };
  return lines;
};

const ICON: Record<Line['state'], string> = { wait: '·', running: '↻', done: '✓', failed: '✗' };

export function IbSimPrepare({ body, ready, onDone, onClose, bars = priceBarsApi, sims = ibSimApi }: IbSimPrepareProps) {
  const t = useT();
  const [lines, setLines] = useState<Line[]>(() => initialLines(ready, t));
  const running = useRef<Promise<unknown> | null>(null);
  const stopped = useRef(false);
  const started = useRef(false);
  const busy = useRef(false);

  const put = (i: number, line: Line) => setLines((all) => all.map((x, j) => (j === i ? line : x)));

  const request = (step: IbSimStep): Promise<{ count: number } | { id: number }> => {
    if (step === 'daily') return sims.dailyPrices({ ticker: body.ticker, from: body.from, to: body.to });
    if (step === 'sim') return sims.run(body);
    return bars.collect(body.ticker, step);
  };

  const runFrom = async (from: number) => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let i = from; i < STEPS.length && !stopped.current; i += 1) {
        put(i, { state: 'running' });
        const asked = request(STEPS[i]!);
        running.current = asked.then(
          () => undefined,
          () => undefined,
        );
        let answer: { count: number } | { id: number };
        try {
          answer = await asked;
        } catch (err) {
          running.current = null;
          if (!stopped.current) put(i, { state: 'failed', ...ibSimFailure(t, err) });
          return;
        }
        running.current = null;
        if (stopped.current) return;
        put(i, { state: 'done', ...('count' in answer ? { count: answer.count } : {}) });
        if ('id' in answer) onDone(answer.id);
      }
    } finally {
      busy.current = false;
    }
  };

  // The cleanup stops the steps of an unmounted popup; StrictMode's second run of the effect takes the stop back.
  useEffect(() => {
    stopped.current = false;
    if (!started.current) {
      started.current = true;
      if (!ready.held) void runFrom(Math.max(0, lines.findIndex((l) => l.state !== 'done')));
    }
    return () => {
      stopped.current = true;
    };
  }, []);

  const stop = () => {
    stopped.current = true;
    onClose(running.current);
  };
  const failed = lines.some((l) => l.state === 'failed');
  const both = ready.bars30m === 'needed' && ready.bars1h === 'needed';

  return (
    <Modal
      title={t('ib.sim.prepare.title', { ticker: body.ticker })}
      onClose={stop}
      // Escape stays off: a stray key must not cancel a 730-day fetch; Cancel, the X and the backdrop close it.
      closeOnEscape={false}
    >
      <p className="mb-3 text-sm text-muted-foreground">{t(both ? 'ib.sim.prepare.new' : 'ib.sim.prepare.some')}</p>
      <ul className="mb-4 space-y-2 text-sm">
        {STEPS.map((step, i) => {
          const line = lines[i]!;
          const tone = line.state === 'failed' ? 'text-destructive' : line.state === 'done' ? 'text-foreground' : 'text-muted-foreground';
          return (
            <li key={step} data-testid={`ibSimStep-${step}`} data-state={line.state} className={`flex flex-wrap items-baseline gap-2 ${tone}`}>
              <span aria-hidden="true" className={line.state === 'done' ? 'text-positive' : ''}>
                {ICON[line.state]}
              </span>
              <span>{t(`ib.sim.step.${step}`)}</span>
              {line.state === 'running' && <small className="text-muted-foreground">{t('ib.sim.step.working')}</small>}
              {line.state === 'done' && line.already && <small className="text-muted-foreground">{t('ib.sim.step.already')}</small>}
              {line.state === 'done' && !line.already && line.count !== undefined && (
                <small className="text-muted-foreground">{t('ib.sim.step.stored', { n: line.count.toLocaleString('en-US') })}</small>
              )}
              {line.state === 'failed' && (
                <>
                  <span className="basis-full pl-5 text-destructive">{line.text}</span>
                  {line.retry && (
                    <Button className="ml-5" onClick={() => void runFrom(i)}>
                      {t('ib.sim.tryAgain')}
                    </Button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex justify-end gap-2">
        <Button onClick={stop}>{t(failed ? 'close' : 'cancel')}</Button>
      </div>
    </Modal>
  );
}
