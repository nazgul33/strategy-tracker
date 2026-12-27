# Broker read alerts: design

Approved by the owner on 2026-12-27.

**Why.** The fills of an account run reach Pending only through reads of the broker account. A read that fails writes one log line and nothing else, so with expired keys the fills stop without a word; and a read after a longer outage looks back one trading day only (or to the oldest stored open order), so orders of the days between are missed until a restart.

**Goals.** The owner is told on Telegram when an account cannot be read, is not told about a hiccup, is told when it works again, and misses no order that Meritz still shows.
**Non-goals.** No sign on the Broker panel, no change to what a read stores or books, no setting.
**Failure even if it works.** Messages that repeat at every read or every restart; a false "login refused" after the owner has fixed the account.

## What the owner sees

| When | Message |
| --- | --- |
| Login refused, or stored credentials unreadable: at the first failed read of any kind | cannot be read, why, whose fills do not arrive, what to do |
| No answer, a refused read, an unreadable answer, or an error in the app: at the second failed read in a row (16:20, 20:10, server start) | not read since when, why, whose fills do not arrive, the app keeps trying |
| Told, and the reason becomes one that only the owner can fix | that message, at once |
| Still failing | one reminder on each trading day, with the 20:10 read, unless something was told that day already |
| Read again after a message | can be read again, orders since when were read |
| The gap is longer than a read goes back (7 days), for an account that a read was counted for | the days that may be missing, to compare with the platform and enter what is not there; they start after a last good read's day when it began at 20:00 New York or later |
| The server starts without `BROKER_SECRET_KEY` while a run that is not closed uses an account | broker accounts are off, whose fills do not arrive; at each start |

A failed read that only a live notice asked for counts for nothing but the first row. A login counts as refused only when the platform's answer speaks of the credentials. What was stored is forgotten only when no read was counted since the oldest run that is not closed was created. A good read of any kind ends the outage. A message that reached no chat counts as not told.

## Catching up
A read goes back to the later of the last good read and the creation of the oldest run that is not closed, also with no good read stored, when that is before the trading day before; 7 days at most, as at server start.

## Approaches
- **State stored per account (chosen).** One small table. Survives a restart, and gives the catch-up its last good read.
- State in memory: no migration, but a restart forgets the outage, repeats messages and cannot catch up.
- A message at every failure: no state, but a network hiccup alarms for nothing.
