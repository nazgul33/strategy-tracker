// What the Vision review page needs from a strategy: where its kept screenshots come from (one route for every strategy, filtered by
// `?strategy=`), how one is deleted, and where its run page is.
import { api } from './api';
import type { VisionPeriod, VisionReviewEntryDto, VisionStrategy, VisionSummaryDto } from './api.types';

export interface VisionReviewProps {
  source: {
    list(): Promise<VisionReviewEntryDto[]>;
    remove(captureId: number): Promise<void>;
    /** The accuracy summary of the reads made in the last 7, 30 or 90 days or ever. */
    summary(period: VisionPeriod): Promise<VisionSummaryDto>;
  };
  runHref(runId: number): string;
}

/** The page's props for a strategy: the same source over `GET /api/vision-reviews?strategy=` and `DELETE /api/vision-reviews/:captureId`, with the strategy's run address and `GET /api/vision-reviews/summary?strategy=`. */
export function visionReviewFor(strategy: VisionStrategy): VisionReviewProps {
  return {
    source: { list: () => api.listVisionReviews(strategy), remove: (captureId) => api.deleteVisionReview(captureId), summary: (period) => api.visionSummary(strategy, period) },
    runHref: (runId) => `#/${strategy}/${runId}`,
  };
}

export const MR_VISION_REVIEW = visionReviewFor('mr');
export const IB_VISION_REVIEW = visionReviewFor('ib');
export const VR_VISION_REVIEW = visionReviewFor('vr');

/** One lookup by strategy for the app's routes. */
export const VISION_REVIEW_OF: Record<VisionStrategy, VisionReviewProps> = { mr: MR_VISION_REVIEW, ib: IB_VISION_REVIEW, vr: VR_VISION_REVIEW };
