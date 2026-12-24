# Find models: design

Status: approved by the owner on 2026-12-24.

## Intent
A vision model name is required: a server with several models needs it, and the Vision review figures are grouped by it. Typing the exact name is a chore. Settings > Screenshot AI asks the server for its models and the owner picks one.

## Approaches
- **Pick from a list (chosen).** The saved name stays explicit, so the figures stay reliable.
- **Allow blank and use the server's only model.** Less to set, but a model swapped on the server would silently change what reads the screenshots.
- **Load the list on its own.** Rejected: the app contacts the vision server only when the owner asks.

## Behavior
```
Vision model
[ Qwen3.8-Flash-Next            ]  [Find models]
In use: Qwen3.8-Flash-Next (Settings)
[ Qwen3.8-Flash-Next          ✓ ]
[ qwen2.5-vl                    ]
```
- "Find models" asks `GET {base URL}/models` through the app's server, with the URL and key typed on the page, saved or not, by the rules of Test connection.
- The names are shown once each, sorted. Every model is shown: servers do not reliably say which read images. A long list scrolls in its own box.
- A click on a name puts it in the field as an unsaved change and closes the list. Nothing is saved until Save. A name can still be typed.
- A failure leaves the field as it was and says what happened: no URL; no answer within the time limit; the request refused; an answer that is not a model API; no list at this address; an empty list.
- The list and any message clear when the typed URL or key changes; an answer to older values is dropped. The button is free again at once, even while the old request still runs. Removing the saved key clears them too. Test connection follows the same rules.
- The route writes nothing, stores nothing and never answers the key. Its time limit is the vision time limit in effect. No database change.
