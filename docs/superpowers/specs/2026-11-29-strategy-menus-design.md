# Strategy menus and strategy-scoped screenshots — design

Status: approved by the owner on 2026-11-29 (a builder's read-through is folded in)
Date: 2026-11-29
Branch: `feat/strategy-menus`

Points the owner decided are marked "owner". Points the designer settled are marked "my call"
and are open to correction.

## Intent and why

The top menu is flat: Dashboard, Runs, VR, IB, Pending, Vision review, Sim, Settings. "Runs",
"Pending", "Vision review" and "Sim" read as app-wide but serve mean reversion (MR) only. With
three strategies, the menu should say which strategy a screen belongs to, and a screenshot should
be handed in for a named strategy instead of being guessed from its ticker.

The owner's words: "Current Runs screen is only about Mean Reversion strategy. Rename it as MR.
The top menu will have Dashboard, MR, VR, IB, Settings. Each strategy will have second level
menu, Runs / Pending / Vision review / Sim, while Dashboard remains as it is. This implies
screenshot upload and vision review becomes strategy specific."

On uploads: "scope image upload by strategy, to remove the 'several active runs' dead end when
one ticker has two or more different strategies."

On Telegram: "when received an image, ask user which strategy is this screenshot for by
presenting buttons with strategies. block other messages until user selects one button."

## Goals

- Top menu: Dashboard, MR, VR, IB, Settings (owner).
- Under each strategy a second menu row: Runs, Pending, Vision review, Sim. All four show for
  every strategy; a screen a strategy does not have shows a "not available yet" page (owner).
- VR gets a Pending page that shows waiting fills across its runs, grouped by run (owner).
- A screenshot is always handed in for one run or one strategy, on the web and on Telegram, and
  is matched against that strategy's runs only (owner).
- Telegram asks "which strategy?" for every un-pinned photo before reading it, and holds
  everything else the owner sends until he answers (owner).

## Non-goals

- Building the missing screens: VR Vision review, VR Sim, IB screenshot intake, IB Vision review,
  IB Sim.
- Any change to the Dashboard page or the Settings page, other than one link target on the
  Dashboard.
- Renaming server API paths (`/api/runs`, `/api/pending`, `/api/sim`, ...). Only web addresses
  change.
- Any change to what happens after a screenshot reaches a run: matching, pending rows,
  confirm / reject, corrections, screenshot retention.
- Holding back messages the bot sends on its own (morning orders, the 04:30 IB orders, alerts,
  booking notices).

## Anti-goals

- An old bookmark or history entry that lands on "Page not found", or a redirect that traps the
  Back button.
- A screenshot handed in for one strategy that writes to a run of another.
- A screenshot sent to the bot that is silently lost: every photo is asked about, taken in,
  cancelled by the owner, or reported as expired or failed.
- A chat that stays blocked with no way out.
- A "not available yet" page that looks like an error.

## Approaches considered

**Menu and addresses.** One sensible way: the strategy becomes the first part of the address and
the menu's second row follows it. Keeping today's flat addresses and only regrouping the menu was
dropped: `#/pending` would be ambiguous the day VR Pending exists, which is this change.

**Missing screens** (owner chose 2):
1. Show only the items that exist. No dead ends, but the three menus differ.
2. All four items everywhere, with "not available yet" pages. Chosen: the menus are uniform.
3. Build the missing screens. Four separate projects.

**VR Pending page** (owner chose 1):
1. One section per run with waiting fills, each reusing the run page's Pending tab. Chosen: no
   new server work, and "Confirm all" and the cycle hold stay per run.
2. One flat table across runs, like MR's. Needs a new endpoint, a second table, and a meaning for
   "Confirm all" across runs.

**Routing.** One sensible way: the caller names a run or a strategy, and the shared routing core
filters its candidates. A separate endpoint or handler per strategy would duplicate the checks.
Keeping the old "no run and no strategy" routing beside the new one was dropped: after this
change neither the web nor Telegram uses it, and it would be a second rule set to keep right
(my call).

**Several photos while a Telegram question is open** (my pick, put to the owner, who did not
object):
1. Queue them and ask about each in turn. Chosen: nothing has to be sent twice.
2. Refuse them until the open question is answered. Simpler, but painful for a batch.

## Design

### Part 1 — Menu and addresses (web)

```
Strategy Tracker   Dashboard  [MR]  VR  IB  Settings        theme/lang  Log out
                   [Runs]  Pending  Vision review  Sim
```

- The second row shows only while a strategy is selected: not on Dashboard, Settings or "Page not
  found" (my call).
- A top item opens that strategy's Runs.
- A run's page highlights Runs; a simulation's page highlights Sim.
- Labels: "MR" is a new catalog entry; the second row reuses the existing Runs / Pending /
  Vision review / Sim entries. English and Korean.
- The MR runs list is titled "MR runs", matching "VR runs" and "IB runs" (my call).

Addresses:

| Screen | MR | VR | IB |
| --- | --- | --- | --- |
| Runs | `#/mr` | `#/vr` | `#/ib` |
| One run | `#/mr/:id` | `#/vr/:id` | `#/ib/:id` |
| Pending | `#/mr/pending` | `#/vr/pending` | `#/ib/pending` |
| Vision review | `#/mr/vision-review` | `#/vr/vision-review` | `#/ib/vision-review` |
| Sim | `#/mr/sim`, `#/mr/sim/:id` | `#/vr/sim` | `#/ib/sim` |

- Query parts keep their meaning: `#/mr/:id?tab=notifications&notice=N`, `#/vr/:id?tab=pending`.
- Old addresses redirect, query included, by replacing the history entry (my call): `#/runs` →
  `#/mr`, `#/runs/:id` → `#/mr/:id`, `#/pending` → `#/mr/pending`, `#/vision-review` →
  `#/mr/vision-review`, `#/sim` → `#/mr/sim`, `#/sim/:id` → `#/mr/sim/:id`.
- Every link the app builds uses the new addresses: run lists, create-run forms, upload result
  lines, System notices, Vision review entries, the simulation pages, and the Dashboard's MR
  "waiting" link (now `#/mr/pending`).

Screens per strategy:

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

VR Pending page (`#/vr/pending`):

- Reads the VR run list and shows one section per run that has waiting fills, whatever the run's
  status: the run's name (a link to its page), its ticker, and the existing Pending panel of that
  run with Edit, Confirm, Reject and Confirm all.
- A section stays on the page after its last fill is decided, until the page is opened again, so
  the Confirm all summary stays readable (my call).
- No run has waiting fills: the existing "No screenshot fills are waiting." note.
- An "Upload screenshot" button, for VR. After an upload that took something in, the page
  re-reads the run list, and sections appear for runs that now have waiting fills.
- The run page's own Pending tab, its pinned upload button, and the "waiting" links on the VR
  runs list and the Dashboard stay as they are.

### Part 2 — One run or one strategy per screenshot (server and web)

Routing core (`wire/capture-route.ts`):

- A request names exactly one of: a pinned run, or a strategy (`mr` or `vr`). The pinned path is
  unchanged.
- With a strategy, the screenshot is read and each ticker in it is matched against that
  strategy's active runs only:
  - exactly one: taken in by that run, as today;
  - none: `no-run`, carrying the strategy so the message can name it;
  - two or more: `ambiguous`, carrying the strategy.
- The "one MR run and one VR run on this ticker: which?" outcome (`choose`) no longer exists.
- IB runs are still never candidates.

HTTP (`POST /api/captures`):

- New form field `strategy`: `mr` or `vr`.
- 400 `invalid-body` when neither `runId` nor `strategy` is sent, when both are, and for any other
  `strategy` value, `ib` included (my call).

Web:

- The upload popup takes a run (pinned, as today) or a strategy. MR Pending opens it with `mr`,
  VR Pending with `vr`.
- Messages name the strategy: "{ticker}: no active MR run." and "{ticker}: several active VR
  runs — open the run you mean and upload from its page." English and Korean.
- "Go to pending" is the main button after a VR upload that left fills waiting, as it is for MR
  today; on the VR Pending page it refreshes the page in place.

A screenshot that holds fills for both an MR run and a VR run of one ticker is handed in twice,
once per strategy. A run still refuses a screenshot it has already taken in, and only that run.

### Part 3 — Telegram asks first

What the owner sees:

```
[photo]
  bot, replying to the photo:  Which strategy is this screenshot for?
                               [ Mean reversion ] [ VR ] [ Cancel ]
(owner presses VR)
  bot:  TQQQ → VR run #5: 3 waiting on its Pending tab     (today's replies, unchanged)
```

- **Pinned photos** (caption `7`, `#7` or `/capture 7`) need no question: the caption names the
  run. With nothing parked in the chat they are taken in at once, as today. While a question is
  open they wait their turn in the queue like any other photo, and are taken in without a
  question when they reach the front (my call: blocking then has no exception, and nothing has
  to be sent twice).
- **Every other photo** is parked unread, with the day it arrived, and asked about. The question
  is sent as a reply to its photo, so it is clear which screenshot it means (my call). Buttons:
  Mean reversion, VR, Cancel. IB has no button, because it takes no screenshots; "Both" is gone
  (my call, not objected to).
- **An answer** (Mean reversion or VR) reads the screenshot and routes it with that strategy, as
  in Part 2. The replies are today's, with `no-run` and `ambiguous` naming the strategy. Dates
  missing from the screenshot are filled with the day the photo arrived, not the day of the
  answer, as today. If the read or the take-in fails, the bot says so as today and the photo has
  to be sent again.
- **Cancel** discards the parked screenshot and says so in one line (my call).
- **One question at a time per chat.** A photo that arrives while a question is open is parked
  behind it and acknowledged with one line saying it is queued. When an answer or a cancel has
  been carried out and its replies are sent, the bot moves to the oldest queued photo: it asks
  about it, or takes it in if it is pinned and then moves on to the next.
- **Blocking** (owner): while a chat has a parked photo, asked or queued, everything else the
  owner sends there gets the same reply instead of its usual effect: "Choose a strategy for the
  screenshot first". The owner's words: "all the other commands and messages should be replied
  with 'choose a strategy first'." That is every command, known or not (`/status`, `/orders`,
  `/start`, `/help`, ...), every other message (plain text, a sticker, a file, anything the bot
  ignores today), and every button press other than the open question's own, Yes / No on waiting
  fills included. The only things not answered that way are the open question's buttons and
  photos, which queue. The reply repeats the open question's buttons so he need not scroll (my
  call). Blocking is per chat. Messages the bot sends on its own are never held.
- **Expiry**: a parked photo expires 24 hours after it arrived, as a parked question does today.
  Expired photos are deleted at server start and whenever the bot handles a message, so an
  expired question no longer blocks. A press on an expired or already answered question gets
  today's short replies.
- **Expiry is reported, without a timer** (my call, after the builder's read-through): whenever
  a sweep deletes photos that were never answered, cancelled or taken in, their chat gets one
  line saying how many screenshots expired and to send them again. The server-start sweep runs
  before the bot is up, so its line is sent once the bot can send. There is no scheduled job:
  the line arrives at server start or the next time the owner writes, not at the 24-hour mark.
- **The queue moves on whenever the bot handles a message**: after the sweep, if the chat has
  parked photos and none is being asked about (the front one expired, or its question was never
  sent), the bot takes in a pinned photo at the front or asks about the next un-pinned one.
- **If sending a question fails**, the photo stays parked, and the next thing the owner sends
  gets the blocking reply, which carries the buttons.
- **VR cycle hold** (my call): today a question left open holds the next cycle step of the VR run
  it names. A parked photo now names no run, so while any parked photo is unexpired it holds the
  next cycle step of every active VR run, because it may carry fills for any of them.

Data:

- `capture_choices` keeps its role (one row per parked photo) and loses what is no longer known
  when it is written: the ticker, the two run ids and the fills. It gains what the design above
  needs (for example the photo's message id, and "cancel" as an answer).
- The migration deletes the rows the table holds (my call): they are open questions at most 24
  hours old, in the old shape. Pressing one of their buttons afterwards gets the "expired" reply.

### Tests and docs

- Web: route parsing for every new address and every redirect; the menu's two rows and what is
  highlighted on each screen; the "not available yet" pages; the VR Pending page (sections, empty
  note, a section staying after its last decision, the upload and the re-read); the upload popup
  with a strategy and the new messages; every changed link.
- Server routing: each strategy with one run, none and several; a ticker shared by an MR and a VR
  run going to the named side only; the pinned path unchanged; the HTTP field and its 400 cases.
- Telegram: the question on an un-pinned photo and none on a pinned one; each answer and Cancel;
  a second press; expiry, its one-line report (from a message-time sweep and from the
  server-start sweep) and the queue moving on past an expired front photo; three photos in a row
  asked in order; a pinned photo queued behind an
  open question and taken in at its turn; every blocked command, plain message and press getting
  the reminder with buttons; the bot's own messages not held; a failed question send
  recovering on the next message; the arrival day used for missing dates; the VR hold.
- Migration: the new statements pinned in `apps/server/test/migration-sql.test.ts` where they are
  hand-written.
- E2E: uploads in `scripts/e2e-web-upload.ts` and `scripts/e2e-vr-capture.ts` name a run or a
  strategy; the ticker shared by an MR and a VR run is taken in by the MR run with `mr` and by
  the VR run with `vr`; an upload naming neither is refused.
- `AGENTS.md`: the repo map, the project overview's Telegram sentence, and the conventions about
  `capture_choices` and a shared ticker.

## Left to the builder

- File and component names, how the layout receives the second row, and the shape of the route
  type. `components/hooks.tsx` holds the route parser today; split it out if the file nears the
  300-line limit. `wire/capture.ts` is at 268 lines; the blocking check and the queue go in their
  own module.
- The columns of `capture_choices` beyond what is stated, the button-data format, and how
  "the chat has a parked photo" is checked without two photos arriving together both being asked.
- How `/start` and `/help`, which the bot package answers itself today, reach the blocking check.
- How the server-start sweep's expiry line reaches the bot; `apps/server/test/main-boot-order.test.ts`
  pins the boot order.
- All new wording, in English and Korean.
- The order of the work. Suggested: Part 2's routing core, Part 1, the web side of Part 2, Part 3.

## Amendments — 2026-11-29, after the whole-branch review

The owner ruled on four follow-ups once the branch was reviewed. His words:

> All vision read defaults to 60 seconds, and configurable in settings, bot's vision read use
> this setting too. [...] Group chats are not supported. Screenshots sent "as file": ask for a
> photo. All old addresses or unknown path all redirects to dashboard.

Where these differ from the text above, they replace it.

### A1 — One time limit for every vision read (owner)

- Every vision read, from a web upload or from the bot, stops after a time limit. The default is
  60 seconds.
- The limit is a setting, shown and changed on the web Settings page, in whole seconds.
- It is read on every capture, like the vision API key, so a change applies without a restart
  (my call).
- Allowed values are 5 to 240 seconds (my call: the web server can keep a request open for at
  most 255 seconds, and an upload must be answered inside that). A stored value outside the range
  or not a number counts as the default.
- The web server keeps an upload's connection open for 255 seconds, so the answer always arrives
  whatever limit is set (my call). This replaces the fixed 50-second limit and 60-second
  connection window of the web upload design.
- A read that ran out of time is answered on Telegram with its own line, "Vision took too long to
  answer — nothing was taken in. Send the screenshot again.", not with the vision-setup advice
  (my call). The web already words it.

### A2 — Group chats are not supported (owner)

- The bot is for the owner's private chat. Blocking stays per chat. The README says so.

### A3 — A screenshot sent "as file" is asked for as a photo (owner)

- An image sent to the bot as a file (a Telegram document whose type is an image) is answered
  "Send the screenshot as a photo, not as a file." Nothing is read or parked.
- While the chat has a parked photo, the blocking reply comes instead, as for every other message
  (my call).
- Other files are ignored, as today (my call).

### A4 — Any address that is not a page opens the Dashboard (owner)

- This replaces "Old addresses redirect" in Part 1. The old flat addresses (`#/runs`,
  `#/runs/:id`, `#/pending`, `#/vision-review`, `#/sim`, `#/sim/:id`) are no longer mapped to
  their new places. They, and every other address that is not a page (an unknown word, a run id
  that is not a positive number, an extra part), open the Dashboard.
- The address bar is changed to `#/dashboard` by replacing the history entry, so Back still leaves
  the app's previous page (my call, as before).
- The "Page not found" page is removed.
- Signed out, such an address goes to the sign-in page as every address does, and then to the
  Dashboard.
