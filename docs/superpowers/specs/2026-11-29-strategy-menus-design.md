# Strategy menus — design

Status: draft, waiting for the owner's approval
Date: 2026-11-29
Branch: `feat/strategy-menus`

## Intent and why

The top menu is flat: Dashboard, Runs, VR, IB, Pending, Vision review, Sim, Settings. "Runs",
"Pending", "Vision review" and "Sim" read as app-wide but serve mean reversion (MR) only. With
three strategies the menu should say which strategy a screen belongs to.

The owner's words: "Current Runs screen is only about Mean Reversion strategy. Rename it as MR.
The top menu will have Dashboard, MR, VR, IB, Settings. Each strategy will have second level
menu, Runs / Pending / Vision review / Sim, while Dashboard remains as it is. This implies
screenshot upload and vision review becomes strategy specific."

## Goals

- Top menu: Dashboard, MR, VR, IB, Settings.
- Under each strategy a second menu row: Runs, Pending, Vision review, Sim. All four show for
  every strategy (owner's decision).
- A screen a strategy does not have yet shows a plain "not available yet" page (owner's decision).
- A screenshot uploaded from a strategy's Pending page is matched against that strategy's runs
  only, so a ticker held by runs of different strategies is no longer "several active runs"
  (owner's decision).
- VR gets a Pending page that shows waiting fills across its runs, grouped by run (owner's
  decision).

## Non-goals

- Building the missing screens: VR Vision review, VR Sim, IB screenshot intake, IB Vision review,
  IB Sim.
- Any change to the Dashboard page or the Settings page, other than one link target on the
  Dashboard.
- Any change to Telegram: photos, captions, the "which strategy?" question, replies.
- Renaming server API paths (`/api/runs`, `/api/pending`, `/api/sim`, ...). Only web addresses
  change.
- Any schema change.

## Anti-goals

- An old bookmark or history entry that lands on "Page not found".
- A redirect that traps the Back button.
- A scoped upload that writes to a run of another strategy.
- A "not available yet" page that looks like an error.

## Approaches considered

**Menu and addresses.** One sensible way: the strategy becomes the first part of the address and
the menu's second row follows it. Keeping today's flat addresses and only regrouping the menu was
dropped: `#/pending` would stay ambiguous the day VR Pending exists, which is this change.

**Missing screens** (owner chose 2):
1. Show only the items that exist. No dead ends, but the three menus differ.
2. All four items everywhere, with "not available yet" pages. Chosen: the menus are uniform.
3. Build the missing screens. Four separate projects.

**VR Pending page** (owner chose 1):
1. One section per run with waiting fills, each reusing the run page's Pending tab. Chosen: no
   new server work, and "Confirm all" and the cycle hold stay per run.
2. One flat table across runs, like MR's. Needs a new endpoint, a second table, and a meaning for
   "Confirm all" across runs.

**Upload scoping.** One sensible way: the upload names its strategy and the shared routing core
filters its candidates. A separate endpoint per strategy would duplicate the route's checks.

## Design

### Menu

```
Strategy Tracker   Dashboard  [MR]  VR  IB  Settings        theme/lang  Log out
                   [Runs]  Pending  Vision review  Sim
```

- The second row shows only while a strategy is selected: not on Dashboard, Settings or "Page not
  found".
- A top item opens that strategy's Runs.
- A run's page highlights Runs; a simulation's page highlights Sim.
- Labels: "MR" is a new catalog entry; the second row reuses the existing Runs / Pending /
  Vision review / Sim entries. English and Korean.
- The MR runs list is titled "MR runs", matching "VR runs" and "IB runs" *(my call)*.

### Addresses

| Screen | MR | VR | IB |
| --- | --- | --- | --- |
| Runs | `#/mr` | `#/vr` | `#/ib` |
| One run | `#/mr/:id` | `#/vr/:id` | `#/ib/:id` |
| Pending | `#/mr/pending` | `#/vr/pending` | `#/ib/pending` |
| Vision review | `#/mr/vision-review` | `#/vr/vision-review` | `#/ib/vision-review` |
| Sim | `#/mr/sim`, `#/mr/sim/:id` | `#/vr/sim` | `#/ib/sim` |

- Query parts keep their meaning: `#/mr/:id?tab=notifications&notice=N`, `#/vr/:id?tab=pending`.
- Old addresses redirect, query included, by replacing the history entry: `#/runs` → `#/mr`,
  `#/runs/:id` → `#/mr/:id`, `#/pending` → `#/mr/pending`, `#/vision-review` →
  `#/mr/vision-review`, `#/sim` → `#/mr/sim`, `#/sim/:id` → `#/mr/sim/:id`.
- Every link the app builds uses the new addresses: run lists, create-run forms, upload result
  lines, System notices, Vision review entries, the simulation pages, and the Dashboard's MR
  "waiting" link (now `#/mr/pending`).

### Screens per strategy

| | MR | VR | IB |
| --- | --- | --- | --- |
| Runs | today's Runs page | today's page | today's page |
| Pending | today's Pending page | new, below | not available yet |
| Vision review | today's page | not available yet | not available yet |
| Sim | today's pages | not available yet | not available yet |

- MR's four screens move as they are. MR Vision review already lists MR screenshots only (VR
  keeps none), so it needs no server change.
- "Not available yet" is one shared page: the screen's name as the heading and one line, "{screen}
  is not available for {strategy} yet." Neutral styling, no upload button. English and Korean.

### VR Pending page (`#/vr/pending`)

- Reads the VR run list and shows one section per run that has waiting fills, whatever the run's
  status: the run's name (a link to its page), its ticker, and the existing Pending panel of that
  run with Edit, Confirm, Reject and Confirm all.
- A section stays on the page after its last fill is decided, until the page is opened again, so
  the Confirm all summary stays readable *(my call)*.
- No run has waiting fills: the existing "No screenshot fills are waiting." note.
- An "Upload screenshot" button, scoped to VR. After an upload that took something in, the page
  re-reads the run list, and sections appear for runs that now have waiting fills.
- The run page's own Pending tab, its pinned upload button, and the "waiting" links on the VR
  runs list and the Dashboard stay as they are.

### Upload scoping

Server:

- `POST /api/captures` takes an optional form field `strategy`: `mr` or `vr`.
- The routing core (`wire/capture-route.ts`) takes the same optional scope. With a scope, an
  un-pinned screenshot considers only that strategy's active runs, per ticker:
  - exactly one: taken in by that run, as today;
  - none: `no-run`, carrying the scope so the message can name the strategy;
  - two or more: `ambiguous`, carrying the scope.
  A scoped request never produces the "which strategy?" choice.
- Without a scope nothing changes. Telegram passes none.
- 400 `invalid-body` for any other `strategy` value, `ib` included (IB takes no screenshots), and
  for `strategy` sent together with `runId`: the pinned run already decides *(my call)*.

Web:

- The upload popup takes either a run (pinned, as today) or a strategy. MR Pending opens it with
  `mr`, VR Pending with `vr`. The web no longer sends an upload that has neither.
- Scoped messages name the strategy: "{ticker}: no active MR run." and "{ticker}: several active
  VR runs — open the run you mean and upload from its page." English and Korean.
- "Go to pending" is the main button after a VR-scoped upload that left fills waiting, as it is
  for MR today; on the VR Pending page it refreshes the page in place.

### Tests and docs

- Web: route parsing for every new address and every redirect; the menu's two rows and what is
  highlighted on each screen; the "not available yet" pages; the VR Pending page (sections, empty
  note, a section staying after its last decision, the scoped upload and the re-read); upload
  popup scoping and the new messages; every changed link.
- Server: routing with each scope (one run, none, several, a ticker shared by an MR and a VR
  run); the route's new field and its 400 cases; Telegram routing unchanged.
- E2E (`scripts/e2e-vr-capture.ts`): the ticker shared by an MR and a VR run is taken in by the
  MR run with scope `mr` and by the VR run with scope `vr`; the un-scoped upload stays "several
  active runs".
- `AGENTS.md`: the repo map, and the line about a shared ticker on an un-pinned web upload.

## Left to the builder

- File and component names, how the layout receives the second row, and the shape of the route
  type. `components/hooks.tsx` holds the route parser today; split it out if the file nears the
  300-line limit.
- The Korean wording of the new entries.
- The order of the work. Suggested: addresses and redirects, the menu, the placeholder page, VR
  Pending, upload scoping.
