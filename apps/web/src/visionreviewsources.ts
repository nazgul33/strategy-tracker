// What the Vision review page needs from a strategy: where its kept screenshots come from, how one
// is deleted, and where its run page is.
import { api } from './api';
import type { VisionReviewEntryDto } from './api.types';
import { ibApi } from './api.ib';

export interface VisionReviewProps {
  source: {
    list(): Promise<VisionReviewEntryDto[]>;
    remove(captureId: number): Promise<void>;
  };
  runHref(runId: number): string;
}

export const MR_VISION_REVIEW: VisionReviewProps = {
  source: { list: () => api.listVisionReviews(), remove: (captureId) => api.deleteVisionReview(captureId) },
  runHref: (runId) => `#/mr/${runId}`,
};

export const IB_VISION_REVIEW: VisionReviewProps = {
  source: { list: () => ibApi.listVisionReviews(), remove: (captureId) => ibApi.deleteVisionReview(captureId) },
  runHref: (runId) => `#/ib/${runId}`,
};
