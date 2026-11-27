# Incidents

Each incident is one Markdown file in this folder. When you commit a file here, the page at
https://status.stage-room.com is rebuilt and published within about two minutes. This works from github.com or the
GitHub phone app, so you can post while Stageroom itself is unreachable.

## Publish an incident (two minutes)

1. Open https://github.com/goker-avci/stageroom-status/tree/main/incidents (phone app: the repository, then
   `incidents`).
2. Open `_template.md`, copy its whole text.
3. Go back to `incidents`, choose **Add file → Create new file**, name it after the date and the problem, for example
   `2026-11-27-panel-not-loading.md`, and paste.
4. Change four lines:
   - `title:` one plain sentence about what people notice ("The panel does not load").
   - `started:` when it began, in UTC (`2026-11-27 10:05`). Turkey is UTC+3: 13:05 in Istanbul is `10:05`. You
     can also write the local time with its offset: `2026-11-27 13:05 +03:00`.
   - `affected:` one or more of `site` (stage-room.com), `app` (app.stage-room.com: panel and the service screens
     use), `pair` (the TV pairing page), separated by commas.
   - the first update under the `---` line: the time, a `·`, and what is happening.
5. Commit directly to `main`. The **Actions** tab shows the rebuild; the page shows the incident at the top, in red,
   while it is open.

Write in English, short and factual: what people notice, what still works, what happens next. No internal names,
no customer names, no guesses about the cause until you know it.

## Add an update

Edit the file (pencil icon) and add a new paragraph **above** the older ones, starting with the time:

```
2026-11-27 10:31 · We found the cause and are rolling back the last change.
```

Then set `state:` to what is true now:

| state | the page shows |
|---|---|
| `investigating` | Investigating |
| `identified` | Cause identified |
| `monitoring` | Fix in place, monitoring |
| `resolved` | Resolved |

## Close it

Set `resolved:` to the time it ended (UTC) and `state: resolved`, and add a last update ("Resolved. ..."). The
incident moves from the top of the page into the Incidents list, where it stays for 90 days after it ended. Keep the
file: it is the record.

## Optional

- A title in another language: add `title.de:`, `title.fr:`, `title.tr:` or `title.es:` lines. The updates are
  always shown in English (the page says so).
- `draft: true` keeps a file off the page (useful to prepare a text). `2026-11-27-example.md` is such a draft and
  shows every field.
- Text may use `**bold**` and links written as `[text](https://...)`; nothing else is formatted, and HTML is shown
  as plain text.
- Files starting with `_` and this README are never shown.

If a line is wrong (a date that cannot be read, an unknown state or component), the page is still published with
a fallback and the Actions run shows a warning that names the file and the line to fix.
