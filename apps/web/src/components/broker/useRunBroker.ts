import { useCallback, useEffect, useRef, useState } from 'react';

import { runBrokerApi } from '../../api.runBroker';
import type { RunBrokerDto } from '../../api.runBroker.types';
import { useRefreshOnFocus } from '../hooks';

/**
 * The broker of a run's page: null for an mPOP run, and until the first read answers. It is read when the page opens and again when the
 * window is looked at again (the owner places his orders at the broker, in another window). A read that fails changes nothing: the page of an
 * account run then looks like an mPOP run's at first, and keeps the panel it shows afterwards.
 */
export function useRunBroker(runId: number): { broker: RunBrokerDto | null; reload(): Promise<void> } {
  const [read, setRead] = useState<{ runId: number; broker: RunBrokerDto | null } | null>(null);
  const latest = useRef(0);

  // Only the latest read may answer; one that answers after the page left, or after the run changed, is dropped.
  const reload = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const broker = await runBrokerApi.get(runId);
      if (mine === latest.current) setRead({ runId, broker });
    } catch {
      // The session's end is handled where the request is made; any other failure keeps what is shown.
    }
  }, [runId]);

  useEffect(() => {
    void reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);
  useRefreshOnFocus(() => void reload());

  return { broker: read !== null && read.runId === runId ? read.broker : null, reload };
}
