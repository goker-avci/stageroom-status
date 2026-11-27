# Stageroom status

The independent status page of [Stageroom](https://stage-room.com), published at
**https://status.stage-room.com**.

Stageroom's own status page (stage-room.com/status) is served by the same system it reports on, so it goes down
with it. This page does not: it is a static site on GitHub Pages, built by a scheduled GitHub Actions workflow, with
no dependency on Stageroom's servers, database, DNS rules or code. Incidents are Markdown files in this repository,
so they can be posted from github.com or the GitHub phone app while Stageroom is unreachable.

## How it works

1. **Probe** (`probe.mjs`, about every 5 minutes): requests three public addresses from a GitHub-hosted runner:

   | Component | Address | Working when |
   |---|---|---|
   | Website (`site`) | https://stage-room.com/en/ | 200, an HTML page that names Stageroom |
   | App (`app`) | https://app.stage-room.com/api/health | 200 and the JSON `{"ok": true, ...}` |
   | TV pairing page (`pair`) | https://stage-room.com/pair | 200, an HTML page that names Stageroom |

   Each component gets one of four states:

   - **up**: the first attempt answered correctly within 4 seconds;
   - **degraded** ("slow"): it answered correctly but took more than 4 seconds, or only the second attempt succeeded;
   - **down** ("not working"): two attempts 20 seconds apart both failed (an attempt fails on a wrong answer, a
     network error or after 15 seconds);
   - **unknown** ("not known"): the component looked down, but the runner could not reach two neutral endpoints
     outside Stageroom and outside Cloudflare either (`www.gstatic.com/generate_204`, `www.wikipedia.org`). Then
     the runner's own network is the likelier cause, and the probe is not counted as an outage.

2. **Record** (`data/status.json`): the current state per component (with its response time, when it was checked
   and since when it is in that state), the last state change, the last 24 hours of probes compacted (one entry per
   5-minute slot, one letter per component) and 90 days of daily counts per component. A run is filed under its
   5-minute slot: running twice in one slot replaces the first result, and a late run never counts twice.

3. **Build** (`build.mjs`): renders `site/` with a page per language (`/` English, `/de/`, `/fr/`, `/tr/`, `/es/`),
   `404.html`, `robots.txt`, `sitemap.xml`, `CNAME` and `status.json`.

4. **Publish** (`.github/workflows/probe.yml`): uploads `site/` with the official Pages actions. The data file is
   committed back only on a state change or once an hour, to keep the history small. Between those commits the
   newest data lives in the published `status.json`, which the next run reads first (and uses when it is newer
   than the repository copy). A push to `main` (an incident, a page change) rebuilds and publishes without
   probing. Runs never overlap (`concurrency`).

## Thresholds

| What | Value | Where |
|---|---|---|
| Slow answer | more than 4,000 ms | `SLOW_MS` in `lib/core.mjs`. The health endpoint itself allows 3 s for its database and realtime checks. |
| Attempt timeout | 15,000 ms | `TIMEOUT_MS` |
| Retry after a failure | 20 s | `RETRY_DELAY_MS` |
| Slot length | 5 minutes | `SLOT_MS` |
| Day bar | no failed probe: full; estimated downtime under 60 minutes: 60 % height; 60 minutes or more: 30 % height; no data: a stub | `dayLevel` |
| Data commit | on a state change, else at most once an hour | `shouldCommit` |
| "Old result" note | last check more than 20 minutes ago (shown by the browser) | `static/assets/site.js` |

A day's availability is the share of its known probes that answered (up or slow); unknown probes are left out.
The estimated downtime is that failed share of the day's minutes. Days are UTC days.

## The page

- Current state per component from the last probe, with its age ("checked 3 minutes ago"), and an overall line
  ("All systems working").
- 90 days as bars per component (the last 30 on narrow screens), with a text label for every bar.
- Incidents from `incidents/*.md` (see [incidents/README.md](incidents/README.md)); open ones at the top.
- **Live check from your browser**: the visitor's browser loads `https://stage-room.com/favicon-16x16.png` and
  `https://app.stage-room.com/favicon-16x16.png` with a cache-busting query and shows "reachable" or "not reachable"
  per host. Image requests need no CORS. Both hosts serve this 502-byte file from their static assets, with no
  `Cross-Origin-Resource-Policy` header. It shows that the visitor's network reaches the host, not that the whole
  service works, and the page says so.
- Five languages with the same structure; incident updates are written in English (the other pages say so; titles
  can be translated with `title.de:` and so on). The root page sends a first-time visitor to their language by
  `navigator.languages`, except when they came from this site or asked for `/?lang=en`.
- Light and dark by `prefers-color-scheme`, usable from 320 px wide, states never by colour alone (each has a word,
  an icon and, for bars, a height). Stageroom's own logo, colours and type stacks; no web font is loaded.
- No inline script or style. A CSP meta allows only this site's own scripts, styles and images plus image requests
  to `stage-room.com` and `app.stage-room.com`. No third-party request, no analytics, no cookie, no storage.
  (GitHub Pages cannot send headers, so `frame-ancestors` and other header-only protections are not available.)
- The page may be indexed: no `noindex`, a sitemap with `hreflang`, canonical URLs.

## What the page deliberately does not show

- Anything about how Stageroom is built or hosted beyond the three public addresses: no internal component names,
  no error messages, no status codes, no build ids (the health endpoint's `build` field is read but not stored).
- Uptime figures it cannot back: it shows "available on the days with data", never a 90-day figure invented for
  days without probes, and an unknown probe is never counted for or against Stageroom.
- More certainty than one vantage point gives: every probe comes from one GitHub runner in one place, scheduled
  runs can start late or be skipped, and the page says so.
- Other services or sites of the company.

Sentry's uptime monitor and its alert e-mail remain how the operator learns of an outage; this page is for
customers.

## Run it locally

Node 22 or later, nothing to install:

```sh
node probe.mjs          # probes the three public addresses once, updates data/status.json
node build.mjs          # renders site/
node serve.mjs          # preview at http://127.0.0.1:4173/ (PORT=... to change)
node --test             # the tests
```

`STATUS_SEED_URL=` (empty) makes `probe.mjs` skip reading the published copy. `node probe.mjs --seed-only` only
merges the published copy into `data/status.json`, without probing.

## Files

```
probe.mjs                     probe and record
build.mjs                     render site/
serve.mjs                     local preview only
lib/core.mjs                  components, thresholds, state decision, data file, windows, roll-up, commit rule
lib/incidents.mjs             incident files
lib/html.mjs                  escaping and the small Markdown subset
lib/i18n.mjs                  the five languages
lib/render.mjs                the pages
static/                       copied into site/ as is (styles, scripts, logo, favicons)
incidents/                    incident files, a template and a draft example
data/status.json              the data
test/                         node --test
.github/workflows/probe.yml   schedule, build, Pages
trigger/                      a tiny Worker of its own that asks GitHub every 5 minutes to run the probe workflow
```

## The second trigger

GitHub starts scheduled workflows late, and on a quiet repository sometimes only once in hours. `trigger/` is a
Cloudflare Worker of its own (`stageroom-status-trigger`, cron every five minutes) that asks GitHub to run "Probe and
publish" (`workflow_dispatch`). It is separate from Stageroom's Worker on purpose, so a bad deploy or an outage there
does not stop this page; GitHub's own schedule remains the other source. It needs one secret, `GITHUB_TOKEN`: a
fine-grained token for this repository only, with "Actions: read and write". Without it the Worker does nothing.
Deploy and secret commands are in `trigger/wrangler.jsonc`.
