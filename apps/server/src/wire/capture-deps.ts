import type { CaptureInflight } from './capture-inflight';
import type { CaptureRouteDeps, CaptureRouteRepos } from './capture-route';

/**
 * The deps of the screenshot routing the bot's handlers and the web upload route share in production. Masking is on here and nowhere
 * else is it decided: a caller that builds its own routing says it itself, and a test pins that `main` takes these.
 */
export function captureRouteDepsOf<R extends CaptureRouteRepos>(
  parts: Pick<CaptureRouteDeps, 'getVision' | 'today'> & { repos: R; inflight?: CaptureInflight },
): CaptureRouteDeps & { repos: R } {
  return { ...parts, maskScreenshots: true };
}
