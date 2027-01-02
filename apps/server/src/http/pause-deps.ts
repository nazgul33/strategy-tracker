import type { ResumeDeps } from '../wire/run-resume'
import type { HttpDeps } from './app'

/** What the routes resume a run with. */
export const httpPauseDeps = (deps: HttpDeps): ResumeDeps => ({
  repos: deps.repos, allowedChatIds: deps.allowedChatIds, lang: deps.live.lang, today: deps.today, now: deps.now, send: deps.send,
  fetchPriceOfToday: deps.fetchPriceOfToday, splitHooks: deps.splitHooks,
})
