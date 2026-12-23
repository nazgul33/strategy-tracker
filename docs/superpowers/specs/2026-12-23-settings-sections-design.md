# Settings sections: design

Status: approved by the owner on 2026-12-23.

## Intent
The Settings page is one flat page: a form that mixes three topics under one Save, then split decisions, the split calendar, the candle table and the broker accounts. The owner asked for a better structure and chose sections with their own addresses.

Goals:
- each topic is found and saved by itself;
- anything that waits for a decision is seen on opening Settings;
- a message about a setting can link to its section.

Non-goals: new settings, server, database or Telegram changes, a redesign of the tables or of the account dialogs.

Must not happen: a typed value is lost by moving between sections, or a waiting decision is harder to find than today.

## Approaches
- **A. Sections with their own addresses (chosen by the owner).** One topic at a time, linkable. Costs the most work and needs a rule for unsaved changes.
- **B. Summary cards on one page.** State at a glance, but every edit takes one more click and the wide tables fit cards poorly.
- **C. The same page with headings and jump links.** The smallest change, but the page stays long.

## Sections and addresses

| Address | Section | Content |
| --- | --- | --- |
| `#/settings`, `#/settings/vision` | Screenshot AI | vision URL, model, key, Test connection, time limit |
| `#/settings/telegram` | Telegram | message language (today's "Digest language") |
| `#/settings/market` | Market data | split decision note, refusal, "Needs your decision", split calendar, extra tickers, candle table, in this order |
| `#/settings/accounts` | Accounts | the broker accounts, unchanged |

- `#/settings` shows Screenshot AI and keeps its address, so old links work.
- Any other `#/settings/...` address is no page and opens the Dashboard, as every unknown address does.
- The upload dialog's vision links go to `#/settings/vision`.

## Layout

```
Settings
[ 2 items need your decision.  Open Market data ]   <- only while something waits
+--------------------+-------------------------------+
| Screenshot AI    * | Screenshot AI                 |
| Telegram           | URL / Model / Key             |
| Market data      2 | [Test connection]             |
| Accounts           | Time limit                    |
|                    | Unsaved changes [Discard][Save]|
+--------------------+-------------------------------+
```

- Wide screens: the menu is a column on the left. Narrow screens: the same links wrap in a row above the section, like the strategy menu. There is no separate list screen on phones: one menu, no extra tap.
- The current link carries `aria-current="page"`.
- Market data shows the number of open decisions, plus one while the split calendar's refusal is unanswered (once the owner chose "Keep refusing" or accepted, it no longer counts). The banner says the same number on every section except Market data. While the board cannot be read, neither shows a number and Market data shows the error.
- Telegram's notices name "the Settings page" and "Needs your decision". The banner keeps those words true, so no Telegram text changes.

## Saving
- Screenshot AI, Telegram and the extra tickers each have their own Save, which sends only that group's changed fields through the existing `PUT /api/settings`.
- While a group has changes it shows "Unsaved changes" and Discard, which puts back the saved values. Save is off with nothing to send.
- `SettingsPage` holds the typed values and stays mounted across sections, so moving between them loses nothing. A section with unsaved changes has a dot in the menu, with a text for screen readers. No leave dialog. Leaving Settings drops unsaved values, as today.
- Saving one group, or removing the key, keeps the unsaved values of the others, although the settings are read again.
- "Saved" and error lines show in the group they belong to.
- "Remove saved key" is off only while Screenshot AI has unsaved changes, not for changes elsewhere.

## Kept as is
The "In use" lines, the environment placeholders, the Test connection rules, the refresh counter and the refresh on focus. `Default`/`Custom` badges, collapsing healthy candle rows and a count on the top menu are left out: each can follow by itself.

## Left to the builder
- Component names and files, each under about 300 lines; `Settings.tsx` becomes the frame that holds the values.
- Exact styling, from the existing components and theme.

## Checks
- Tests: the addresses; each section's content; drafts kept across sections and across another group's save; Discard; the per-group save bodies; the count and the banner, with a refusal and with a failed read; the upload links. The existing Settings tests move to their sections.
- All copy in the en and ko catalogs.
- A look in a browser at wide and phone widths, in both languages and themes.
- The same change updates `docs/agentic_dev/shared/settings.md`, `split-decisions-web.md`, `candles-ui.md` and `web-shell.md` in that folder, and adds this spec to the folder's design record.
