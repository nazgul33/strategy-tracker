import type { Lang, LangSource } from '@st/telegram/i18n';

import type { RepoSurface } from '../domain/repo-types';
import type { CaptureChoiceRepo } from '../domain/capture-choice';
import type { PendingRepo } from '../domain/repo-types';
import type { IbLoadRepos } from '../domain/ib/load';
import type { IbRepos } from '../domain/ib/repo-types';
import type { VrRepos } from '../domain/vr/repo-types';
import type { CallRecordRepos } from '../domain/vision-records-types';
import type { QueueDeps } from './capture-queue';
import type { CaptureRouteDeps, CaptureRouteRepos } from './capture-route';

export interface CaptureRepos extends RepoSurface, VrRepos, IbRepos, CallRecordRepos {
  ibRefPriceRepo: IbRepos['ibRefPriceRepo'];
  ibCorrectionRepo: IbRepos['ibCorrectionRepo'];
  ibCycleRepo: IbRepos['ibCycleRepo'];
  captureReadRepo: CallRecordRepos['captureReadRepo'];
  pendingRepo: PendingRepo;
  captureChoiceRepo: CaptureChoiceRepo;
  /** `/status` loads an IB run's parts: the stored closes of its ticker and the recorded splits its books count. */
  priceHistoryRepo: IbLoadRepos['priceHistoryRepo'];
  priceSplitRepo: IbLoadRepos['priceSplitRepo'];
  /** Part of what an IB run is read through (`IbLoadRepos`); `/status` only loads its parts and reads no plan. */
  splitCalendarRepo: IbLoadRepos['splitCalendarRepo'];
  priceBarRepo: IbLoadRepos['priceBarRepo'];
  /** The routing reads it to leave account runs out of screenshots (`CaptureRouteRepos`). */
  runBrokerRepo?: CaptureRouteRepos['runBrokerRepo'];
}

export interface CaptureDeps extends CaptureRouteDeps {
  repos: CaptureRepos;
  lang?: LangSource;
  // the clock a waiting screenshot's 24 hours run on
  now?: () => Date;
  // chats told about booking notices; empty: recorded for the web only
  allowedChatIds: string[];
  send(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void>;
  // The reader lane of the capture queue (the default is a real one; tests pass an inline lane) and the typing signal sent while a read runs.
  lane?: QueueDeps['lane'];
  chatAction?: QueueDeps['chatAction'];
  every?: QueueDeps['every'];
}
