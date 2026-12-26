# Mean-reversion naming: design

Status: approved by the owner on 2026-12-26.

## Intent
VR and IB code says which strategy it belongs to, by a folder or a prefix. Mean reversion came first, so most of its code has plain names (`booking.ts`, `RunDetail.tsx`, `/api/runs`) that read as shared. The owner asked for MR code to be named like the other two, and for the documents to match the code.

Goals:
- a file, a main exported name or an API address that serves only mean reversion says so;
- `AGENTS.md`, `README.md` and `docs/agentic_dev/` say what the code does.

Non-goals:
- no change in behaviour, wording, stored data or database tables (they carry `mr_` already);
- no renaming of VR or IB files, including `components/ib/Ib*.tsx` and `components/vr/Vr*.tsx`;
- no splitting of files that mix MR and shared code, but for the four small moves under "Mixed files";
- `docs/superpowers/` is history: old specs, plans and followups keep the old names.

Must not happen: a shared file or address gets an MR name, or a behaviour change hides among the moves.

## Approaches
- **A. Three PRs in order (chosen by the owner).** Moves and names, then API addresses, then the documents. The first changes no behaviour, so a failing test means a rename mistake.
- **B. One PR.** One merge, but the address change and the doc corrections are buried among hundreds of moved files.
- **C. One area at a time (server, web, scripts).** Smaller PRs, but names stay mixed for longer and the docs are edited repeatedly.

## Decided by the owner
- Files, main exported names and API addresses are all renamed.
- Where strategy code sits in a strategy folder, the folder carries the name and the file has no prefix. Elsewhere the file has the prefix.

## What counts as MR-only
A file is MR-only when everything it exports serves only mean reversion. Being imported only by MR files is a hint, not proof. When a file is in doubt it stays as it is and is listed in the PR description.

## PR 1: files and exported names

### Server, `apps/server/src/`

| Now | After |
| --- | --- |
| `domain/mr-*.ts` (6 files) | `domain/mr/*.ts` without the prefix |
| `domain/`: `booking`, `booking-notify`, `capture-corrections`, `capture-dedup`, `capture-identity`, `capture-ingest`, `confirm-pending`, `correction-types`, `corrections`, `move-fills`, `order-ops`, `order-type`, `pending-buckets`, `pending-edit`, `pending-flags`, `pending-picks`, `pool-edit`, `recompute`, `require-run`, `retire-legs`, `sell-attribute`, `sell-match`, `state-json` | `domain/mr/`, same file names |
| `http/routes/`: `runs`, `runs-books`, `runs-create`, `runs-price-history`, `runs-status`, `fills`, `order-cancel`, `pending`, `corrections`, `sim` | `http/routes/mr-*.ts` |
| `http/`: `booking-deps`, `close-notice`, `price-history-terms` | `http/mr-*.ts` |
| `pipeline/day-plan.ts` | `pipeline/mr-day-plan.ts` |
| `sim/sim.ts`, `sim/serialize.ts` | `sim/mr-sim.ts`, `sim/mr-sim-serialize.ts` |
| `wire/`: `booking-notifier`, `capture-confirm`, `capture-pending-message` | `wire/mr-*.ts` |
| `db/repos-sim.ts` | `db/repos-mr-sim.ts` |

Shared, although they look like MR: `domain/pending-view.ts`, `domain/pending-press.ts`, `domain/pending-evidence.ts`, `domain/fill-fields.ts`, `domain/split-gate.ts`, `domain/run-*.ts`, `http/split-conflict.ts`, `http/routes/run-splits.ts`, `http/routes/run-broker.ts`, `wire/capture.ts`, `wire/capture-status.ts`.

### Web, `apps/web/src/`

| Now | After |
| --- | --- |
| `pages/`: `RunDetail`, `RunsList`, `RunsListTable`, `RunsListBulkBar`, `Pending`, `Sim`, `SimRun` | `MrRun`, `MrRuns`, `MrRunsTable`, `MrRunsBulkBar`, `MrPending`, `MrSim`, `MrSimRun` |
| `components/`: `BucketBoard`, `FillTable`, `MoveFillsResult`, `OrderTable`, `PriceChart`, `RecalcSummary`, `RunHeader`, `RunHistory`, `RunPanels`, `RunStats`, `RunTabs` | `components/mr/`, same file names |
| `components/forms/`: `BucketSelect`, `CloseRunModal`, `CreateRunForm`, `CreateRunSeedFields`, `EditRunModal`, `FillDeleteStep`, `FillDialog`, `FillDialogFields`, `MoveFillsDialog`, `PendingReviewDialog`, `RunAddFill`, `SeedPoolConfirm`, `createRunInput`, `fillDialogInput`, `fillDialogOrders`, `fillDialogProps` | `components/mr/`, same file names |
| `components/forms/MrPendingReview.tsx`, `components/forms/mrReviewAdapter.tsx` | `components/mr/PendingReview.tsx`, `components/mr/reviewAdapter.tsx` |
| `components/SimReplay.tsx`, `components/forms/SimConfigFields.tsx`, `components/forms/SimConfigPanel.tsx`, `simconfig.ts`, `simerrors.ts`, `simview.ts` | `components/mr/sim/`, same file names |
| `cutloss.ts`, `priceHistory.ts` | `components/mr/`, same file names |
| `api.sim.ts`, `api.sim.types.ts`, `api.pending.types.ts`, `api.inputs.types.ts` | `api.mr.sim.ts`, `api.mr.sim.types.ts`, `api.mr.pending.types.ts`, `api.mr.inputs.types.ts` |

What stays in `components/forms/` is shared: `BrokerField`, `brokerChoice`, `KeepImagePrompt`, `Upload*`, `useUploadBatch`. Also shared: `NoticeList`, `Pager`, `RunStatusCell`, `SystemNotices`, `gaps.ts`, `autofee.ts`, `defaultcost.ts`, `priceGrid.ts`, `viewmodels.ts`.

The `page` names in `routes.ts` become `mrRuns`, `mrRun`, `mrPending`, `mrSim` and `mrSimRun`, like `vrRuns` and `ibRuns`. The addresses in the browser (`#/mr/...`) do not change.

### Packages and scripts
- `packages/core/src/fills.ts` and `packages/core/src/seed-pool.ts` become `mr-fills.ts` and `mr-seed-pool.ts`. `@st/core` exports the same names.
- `mean-reversion.ts` in `packages/strategies` keeps its name, as `value-rebalancing.ts` and `infinite-buying.ts` do.
- `scripts/e2e-cutloss.ts`, `e2e-move-fills.ts`, `e2e-order-cancel.ts`, `e2e-order-type.ts`, `e2e-closed-run.ts`, `e2e-sim.ts` and `e2e-sim-drafts.ts` become `scripts/e2e-mr-*.ts`.

### Tests
A test, fixture or fake follows the file it tests: beside it in the web app; in `apps/server/test/` and `packages/*/test/` with `mr-` in front, or after the kind of test when it has one (`http-mr-runs.test.ts`, `db-mr-sim-list.test.ts`), as VR and IB do. `apps/web/src/testing/` files for MR get `mr` (`mrRun.ts`). A test of a shared file keeps its name even when its example is an MR run.

### Exported names
`Mr` goes into the existing name and the words stay (`fillsRouter` becomes `mrFillsRouter`). It applies to:
- the routers, `getSimRepo`, and the web's MR pages and exported components (`FillDialog` becomes `MrFillDialog`);
- the domain functions called from outside `domain/mr/` that name a thing every strategy has: `manualFill`, `seedRun`, `ingestCapture`, `confirmPendingFill`, `rejectPendingFill`, `editPendingFill`, `rebookFill`, `deleteFill`, `moveFills`, `recalcRunState`, `cancelOrder`, `cancelOpenOrders`, `rollStale`, `setRunPool`, `listOpenCorrections`, `applyCorrection`, `dismissCorrection`, `requireRun`, `runSim`, `updateSimRun`, with their `...Unlocked` twins;
- `runBooking` and `requireOpenRun`, used inside the folder, so that they match `manualFill` and `requireRun`.

Names in MR's own words (`attributeSell`, `retireLegs`, `heldChoices`), types, and names used only inside the folder stay. So do catalog keys, test ids, error codes, and the repository names on `repos` (`runRepo`, `fillRepo`): those are used across the whole server and are a change of their own.

### Mixed files
`schema.ts`, `repos.ts`, `repo-types.ts`, `pipeline/day.ts`, `api.ts`, `api.run.types.ts`, `viewmodels.ts`, core's `domain.ts` and Telegram's `digest.ts` keep their names. Four small pieces move, because an MR-named file would otherwise serve VR and IB:
- `RUN_STATUSES_SERVER` from `runs-status.ts` to `domain/run-transitions.ts`;
- `NotificationsPanel` from `RunPanels.tsx` to `components/NotificationsPanel.tsx`;
- the `GET /runs/:id/notifications` handler from `runs-books.ts` to `http/routes/notifications.ts`;
- `DetectedDto` from `api.pending.types.ts` to `api.types.ts` (the Vision review page of every strategy uses it).

Shared files that take a shared type through `booking.ts` (`RepoSurface` in `domain/capture-image.ts`, `wire/capture-types.ts` and `wire/capture-route.ts`) import it from `domain/repo-types.ts` instead.

## PR 2: API addresses

| Now | After |
| --- | --- |
| `/api/runs`, `/api/runs/bulk-status`, `/api/runs/:id` | `/api/mr/runs`, ... |
| `/api/runs/:id/` + `pool`, `gaps`, `price-history`, `orders`, `orders/:orderId/cancel`, `fills`, `fills/move`, `fills/:fillId`, `recalc`, `pending/confirm-checked` | `/api/mr/runs/:id/` + the same |
| `/api/pending`, `/api/pending/view`, `/api/pending/:id`, `/api/pending/:id/confirm`, `/api/pending/:id/reject` | `/api/mr/pending...` |
| `/api/corrections`, `/api/corrections/:id/apply`, `/api/corrections/:id/dismiss` | `/api/mr/corrections...` |
| `/api/sim` and everything under it | `/api/mr/sim...` |

- Unchanged, because they serve more than one strategy: `/api/runs/:id/split`, `/api/runs/:id/split-answers...`, `/api/runs/:id/broker...`, `/api/runs/:id/notifications` (the VR and IB alerts tabs read it too), `/api/captures...`, `/api/trigger/morning` (it runs the VR morning too), and every settings, dashboard, notice, vision, price-bar and split-calendar address. After this PR an id under `/api/runs/` is a run of any strategy.
- Only the front of the address changes. The shape under it, the methods, bodies, answers and error codes stay the same.
- One `mrRouter` in `http/routes/mr.ts` puts the MR routers together and is mounted at `/api/mr`, as `vrRouter` and `ibRouter` are.
- The old addresses answer 404, with no redirect. The server and the web app ship together, so a tab left open across the deploy needs a reload. A script of the owner's that calls the old addresses needs the new ones; the PR description says so.

## PR 3: the documents against the code
- PR 1 and PR 2 already update every path, symbol and address they change in `AGENTS.md`, `README.md` and `docs/agentic_dev/`, in the same commits.
- PR 3 reads all of those documents against the code, section by section: rules, state tables, routes, error codes, wording, schedules, commands. Where they differ, the code wins and the document is fixed.
- When the code looks wrong and the document right, neither is changed. It goes to the owner in `docs/superpowers/followups/2026-12-26-mr-naming-followups.md`.
- The naming rule goes into "Conventions" in `AGENTS.md`, and the repo map gets the `mr/` folders.
- Each fix is listed in the PR description with the code that proves it.

## Left to the builder
- The order of moves inside a PR and the tool used, with `git mv` so history follows.
- Test files not named here, by the rule above.
- Documents near their size cap (`strategies/mr/api.md`, `strategies/mr/capture.md`, `shared/settings.md`) may need a split, since the new paths are longer.

## Checks
- Every PR: `bun run typecheck`, `bun test` with and without the test database, and `scripts/e2e.ts`.
- PR 1: the same number of tests as before (12,238 pass and 674 skip without a database on 2026-12-26), and no assertion changed except for a renamed identifier, `page` value or path. `apps/web/src/catalog.test.ts` reads `pipeline/day-plan.ts` by its path, which the typecheck does not see.
- PR 2: a test that the old MR addresses answer 404 and the shared ones still work for an MR and a VR run; a search finds no old address left outside `docs/superpowers/`.
- PR 3: the docs checker passes, and a second reader checks a sample of the sections marked correct.
