import { Hono } from 'hono'
import type { HttpDeps } from '../app'
import { mrRunsRouter } from './mr-runs'
import { mrFillsRouter } from './mr-fills'
import { mrOrderCancelRouter } from './mr-order-cancel'
import { mrPendingRouter } from './mr-pending'
import { mrCorrectionsRouter } from './mr-corrections'
import { mrSimRouter } from './mr-sim'

/** Mean reversion's routes, under `/api/mr`. */
export function mrRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.route('/', mrRunsRouter(deps))
  r.route('/', mrFillsRouter(deps))
  r.route('/', mrOrderCancelRouter(deps))
  r.route('/', mrPendingRouter(deps))
  r.route('/', mrCorrectionsRouter(deps))
  r.route('/sim', mrSimRouter(deps))
  return r
}
