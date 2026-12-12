import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import type { UploadTarget } from '../../api';
import type { UploadItem } from '../../uploadlines';

export type UploadPhase = 'picking' | 'uploading' | 'done';

/**
 * The batch behind the upload popup: the picked files, the phase, and sending one file at a time.
 * Unmounting mid-batch (browser Back, a hash change) sends no further file, lets the one in flight
 * finish, and calls `onLeftMidBatch` once so the page behind learns an upload happened.
 */
export function useUploadBatch(target: UploadTarget, onLeftMidBatch: () => void) {
  const [phase, setPhaseState] = useState<UploadPhase>('picking');
  const [items, setItems] = useState<UploadItem[]>([]);
  const [uploaded, setUploaded] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [retryingCount, setRetryingCount] = useState(0);
  const phaseRef = useRef<UploadPhase>('picking');
  const mounted = useRef(true);
  const stopRequested = useRef(false);
  const retrying = useRef(new Set<number>());
  const onLeft = useRef(onLeftMidBatch);
  onLeft.current = onLeftMidBatch;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (phaseRef.current === 'uploading') onLeft.current();
    };
  }, []);

  const setPhase = (next: UploadPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  };

  const update = (key: number, patch: Partial<UploadItem>) =>
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  async function send(item: UploadItem) {
    update(item.key, { state: 'reading', events: undefined, error: undefined });
    try {
      const events = await api.uploadCapture(item.file, target);
      if (mounted.current) update(item.key, { state: 'done', events });
    } catch (error) {
      if (mounted.current) update(item.key, { state: 'failed', error });
    }
  }

  async function start() {
    stopRequested.current = false;
    setStopping(false);
    setPhase('uploading');
    setUploaded(true);
    for (const item of items) {
      if (stopRequested.current || !mounted.current) break;
      await send(item);
    }
    if (mounted.current) setPhase('done');
  }

  /** The file in flight finishes; the ones not yet sent are marked so and stay unsent. */
  function stop() {
    stopRequested.current = true;
    setStopping(true);
    setItems((prev) => prev.map((i) => (i.state === 'waiting' ? { ...i, state: 'unsent' } : i)));
  }

  function retry(key: number) {
    const item = items.find((i) => i.key === key);
    if (item === undefined || (item.state !== 'failed' && item.state !== 'done') || retrying.current.has(key)) return;
    retrying.current.add(key);
    setRetryingCount((n) => n + 1);
    void send(item).finally(() => {
      retrying.current.delete(key);
      if (mounted.current) setRetryingCount((n) => n - 1);
    });
  }

  function reset() {
    setItems([]);
    setPhase('picking');
  }

  return { phase, items, setItems, uploaded, stopping, retrying: retryingCount > 0, start, stop, retry, reset };
}
