// The pure part of the status page: components, thresholds, the state decision for one probe, the data file's
// shape, recording a run into it (idempotent per 5-minute slot), the 24-hour and 90-day windows, the daily roll-up
// and the "commit now?" rule. No network, no file system: probe.mjs and build.mjs do the I/O, the tests cover this.

/** The checked parts of Stageroom, in page order. Ids are stable: they key the data file and incident files. */
export const COMPONENTS = [
  {
    id: 'site',
    url: 'https://stage-room.com/en/',
    expect: 'html',
  },
  {
    id: 'app',
    url: 'https://app.stage-room.com/api/health',
    expect: 'health',
  },
  {
    id: 'pair',
    url: 'https://stage-room.com/pair',
    expect: 'html',
  },
];

export const COMPONENT_IDS = COMPONENTS.map((c) => c.id);

/**
 * Thresholds (documented in README.md):
 * - SLOW_MS: a successful answer slower than this is "degraded". The health endpoint itself allows up to 3 s for
 *   its database and realtime checks, so 4 s leaves room for the network between a GitHub runner and Cloudflare.
 * - TIMEOUT_MS: an attempt that takes longer than this has failed.
 * - RETRY_DELAY_MS: a failed attempt is tried once more after this pause; two failures in a row are "down".
 * - SLOT_MS: probes are filed into 5-minute slots; a second run in the same slot replaces the first.
 */
export const SLOW_MS = 4000;
export const TIMEOUT_MS = 15000;
export const RETRY_DELAY_MS = 20000;
export const SLOT_MS = 5 * 60 * 1000;
export const RECENT_MS = 24 * 60 * 60 * 1000;
export const DAYS = 90;
export const COMMIT_EVERY_MS = 60 * 60 * 1000;

/** Neutral endpoints outside Stageroom and outside Cloudflare, used only when a component looks down. */
export const CONTROL_URLS = ['https://www.gstatic.com/generate_204', 'https://www.wikipedia.org/'];

export const STATES = ['up', 'degraded', 'down', 'unknown'];
const STATE_CODE = { up: 'u', degraded: 'd', down: 'x', unknown: 'n' };
const CODE_STATE = { u: 'up', d: 'degraded', x: 'down', n: 'unknown' };

// ---------------------------------------------------------------------------------------------------------------
// One response

/**
 * Whether an answer counts as working. `expect: 'html'` wants 200, an HTML content type and a page that names
 * Stageroom; `expect: 'health'` wants 200 and the JSON `{ ok: true }` of GET /api/health.
 */
export function responseOk(expect, status, contentType, body) {
  if (status !== 200) return false;
  const type = String(contentType || '').toLowerCase();
  const text = String(body || '');
  if (expect === 'health') {
    try {
      return JSON.parse(text).ok === true;
    } catch {
      return false;
    }
  }
  return type.includes('text/html') && /<html[\s>]/i.test(text) && text.includes('Stageroom');
}

// ---------------------------------------------------------------------------------------------------------------
// One component, one run

/**
 * The state from one or two attempts (`{ ok, ms }`): first answer fine and fast → up; fine but slower than
 * `slowMs` → degraded; first failed, second fine → degraded (a retry was needed); both failed → down.
 */
export function decideState(attempts, slowMs = SLOW_MS) {
  const [first, second] = attempts;
  if (!first) return { state: 'unknown', ms: null, retried: false };
  if (first.ok) return { state: first.ms > slowMs ? 'degraded' : 'up', ms: first.ms, retried: false };
  if (second && second.ok) return { state: 'degraded', ms: second.ms, retried: true };
  return { state: 'down', ms: null, retried: Boolean(second) };
}

/**
 * The runner-offline rule: when a component is down but none of the control requests got through either, the
 * runner's own network is the likelier cause, so that probe is recorded as "unknown", never as an outage.
 * `controlOk` is true, false, or null when no control request was needed.
 */
export function applyRunnerRule(results, controlOk) {
  if (controlOk !== false) return results;
  const out = {};
  for (const [id, r] of Object.entries(results)) out[id] = r.state === 'down' ? { ...r, state: 'unknown' } : r;
  return out;
}

/** Overall state: any down → down; else any unknown → unknown; else any degraded → degraded; else up. */
export function overallState(states) {
  const list = COMPONENT_IDS.map((id) => states[id] || 'unknown');
  if (list.includes('down')) return 'down';
  if (list.includes('unknown')) return 'unknown';
  if (list.includes('degraded')) return 'degraded';
  return 'up';
}

// ---------------------------------------------------------------------------------------------------------------
// Time helpers (UTC throughout)

/** "2026-11-27T10:05Z": the start of the 5-minute slot that contains `ms`. */
export function slotKey(ms) {
  const start = Math.floor(ms / SLOT_MS) * SLOT_MS;
  return new Date(start).toISOString().slice(0, 16) + 'Z';
}

export function slotMs(key) {
  return Date.parse(key.replace(/Z$/, ':00Z'));
}

/** "2026-11-27": the UTC day of `ms`. */
export function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The 90 UTC days ending with the day of `nowMs`, oldest first. */
export function dayWindow(nowMs, days = DAYS) {
  const today = Date.parse(dayKey(nowMs) + 'T00:00:00Z');
  const out = [];
  for (let i = days - 1; i >= 0; i--) out.push(dayKey(today - i * 86400000));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The data file

/**
 * data/status.json:
 * {
 *   version: 1,
 *   updatedAt: ISO of the latest recorded run,
 *   committedAt: ISO of the last time the workflow committed this file (null before the first),
 *   components: { [id]: { state, checkedAt, ms, since, lastChange: { from, to, at } | null } },
 *   lastStateChange: { component, from, to, at } | null,
 *   recent: [ { t: slot key, s: "uux" (one state code per component, COMPONENT_IDS order), ms: [n|null,...] } ],
 *   daily: { [id]: { "YYYY-MM-DD": [up, degraded, down, unknown] } }
 * }
 * State codes in `recent`: u up, d degraded, x down, n unknown.
 */
export function emptyData() {
  const daily = {};
  for (const id of COMPONENT_IDS) daily[id] = {};
  return { version: 1, updatedAt: null, committedAt: null, components: {}, lastStateChange: null, recent: [], daily };
}

/** A parsed file is used only if it has this shape; anything else is ignored (never trusted half-way). */
export function isValidData(d) {
  return Boolean(
    d &&
      typeof d === 'object' &&
      d.version === 1 &&
      d.components &&
      typeof d.components === 'object' &&
      Array.isArray(d.recent) &&
      d.daily &&
      typeof d.daily === 'object' &&
      (d.updatedAt === null || typeof d.updatedAt === 'string'),
  );
}

/** A copy with every component present in `daily` (new components can be added later). */
export function normalize(d) {
  const base = isValidData(d) ? structuredClone(d) : emptyData();
  for (const id of COMPONENT_IDS) if (!base.daily[id] || typeof base.daily[id] !== 'object') base.daily[id] = {};
  if (!('committedAt' in base)) base.committedAt = null;
  if (!('lastStateChange' in base)) base.lastStateChange = null;
  return base;
}

/** Of the repository copy and the published copy, the valid one with the later `updatedAt`. */
export function pickNewer(a, b) {
  const va = isValidData(a);
  const vb = isValidData(b);
  if (!va && !vb) return emptyData();
  if (!va) return b;
  if (!vb) return a;
  return Date.parse(b.updatedAt || 0) > Date.parse(a.updatedAt || 0) ? b : a;
}

function encodeStates(states) {
  return COMPONENT_IDS.map((id) => STATE_CODE[states[id]] || 'n').join('');
}

export function decodeEntry(entry) {
  const states = {};
  const ms = {};
  COMPONENT_IDS.forEach((id, i) => {
    states[id] = CODE_STATE[entry.s?.[i]] || 'unknown';
    ms[id] = Array.isArray(entry.ms) ? entry.ms[i] ?? null : null;
  });
  return { t: entry.t, states, ms };
}

function bump(daily, id, day, state, by) {
  const counts = daily[id][day] || [0, 0, 0, 0];
  const i = STATES.indexOf(state);
  counts[i] = Math.max(0, counts[i] + by);
  if (counts.every((n) => n === 0)) delete daily[id][day];
  else daily[id][day] = counts;
}

/**
 * Records one run (`results`: { [id]: { state, ms } } taken at `atMs`) and returns `{ data, changed }`.
 * - Idempotent per 5-minute slot: a second run in the same slot replaces the first in `recent` and in the daily
 *   counts, so running twice never counts a probe twice.
 * - A late run is filed under the slot it actually ran in; skipped slots are simply absent (no data, not down).
 * - A run older than the newest one recorded adds to the history but never overwrites the current state.
 * - Prunes `recent` to 24 hours and `daily` to the 90-day window.
 * `changed` is true when any component's current state differs from before (or there was none).
 */
export function recordRun(input, results, atMs) {
  const data = normalize(input);
  const t = slotKey(atMs);
  const day = dayKey(slotMs(t));

  const existing = data.recent.findIndex((e) => e.t === t);
  if (existing !== -1) {
    const old = decodeEntry(data.recent[existing]);
    for (const id of COMPONENT_IDS) bump(data.daily, id, day, old.states[id], -1);
    data.recent.splice(existing, 1);
  }
  const states = {};
  for (const id of COMPONENT_IDS) states[id] = results[id]?.state || 'unknown';
  data.recent.push({ t, s: encodeStates(states), ms: COMPONENT_IDS.map((id) => (results[id]?.ms == null ? null : Math.round(results[id].ms))) });
  data.recent.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const id of COMPONENT_IDS) bump(data.daily, id, day, states[id], 1);

  let changed = false;
  const newest = data.updatedAt ? Date.parse(data.updatedAt) : -Infinity;
  if (atMs >= newest) {
    const at = new Date(atMs).toISOString();
    for (const id of COMPONENT_IDS) {
      const prev = data.components[id];
      const state = states[id];
      const differs = !prev || prev.state !== state;
      if (differs) {
        changed = true;
        const change = prev ? { from: prev.state, to: state, at } : null;
        data.components[id] = { state, checkedAt: at, ms: results[id]?.ms == null ? null : Math.round(results[id].ms), since: at, lastChange: change };
        if (change) data.lastStateChange = { component: id, ...change };
      } else {
        data.components[id] = { ...prev, checkedAt: at, ms: results[id]?.ms == null ? null : Math.round(results[id].ms) };
      }
    }
    data.updatedAt = at;
  }

  prune(data, Math.max(atMs, newest));
  return { data, changed };
}

/** Drops `recent` entries older than 24 hours and daily counts outside the 90-day window ending at `nowMs`. */
export function prune(data, nowMs) {
  const cutoff = nowMs - RECENT_MS;
  data.recent = data.recent.filter((e) => slotMs(e.t) > cutoff);
  const keep = new Set(dayWindow(nowMs));
  for (const id of Object.keys(data.daily)) {
    for (const day of Object.keys(data.daily[id])) if (!keep.has(day)) delete data.daily[id][day];
  }
  return data;
}

// ---------------------------------------------------------------------------------------------------------------
// Roll-up for the page

/** Share of known probes that answered (up or degraded), or null when the day has no known probe. */
export function availability(counts) {
  if (!counts) return null;
  const [up, degraded, down] = counts;
  const known = up + degraded + down;
  return known === 0 ? null : (up + degraded) / known;
}

/**
 * The bar level of one day. No known probe → none; no failed probe → up; otherwise the downtime is estimated as
 * the failed share of the day's minutes (`dayMinutes`: 1440, or the minutes so far for today): under 60 → partial,
 * 60 or more → major.
 */
export function dayLevel(counts, dayMinutes = 1440) {
  const share = availability(counts);
  if (share === null) return 'none';
  if (counts[2] === 0) return 'up';
  return estimatedDownMinutes(counts, dayMinutes) < 60 ? 'partial' : 'major';
}

export function estimatedDownMinutes(counts, dayMinutes = 1440) {
  const share = availability(counts);
  if (share === null) return 0;
  return Math.round((1 - share) * dayMinutes);
}

/** The 90 days of one component, oldest first: { day, counts|null, availability, level, checks }. */
export function componentDays(data, id, nowMs) {
  const days = dayWindow(nowMs);
  const today = dayKey(nowMs);
  const minutesToday = Math.max(1, Math.round((nowMs - Date.parse(today + 'T00:00:00Z')) / 60000));
  return days.map((day) => {
    const counts = data.daily?.[id]?.[day] || null;
    const minutes = day === today ? minutesToday : 1440;
    return {
      day,
      counts,
      availability: availability(counts),
      level: dayLevel(counts, minutes),
      checks: counts ? counts[0] + counts[1] + counts[2] : 0,
    };
  });
}

/** Availability over the whole window (known probes only), or null without data. */
export function windowAvailability(data, id, nowMs) {
  let ok = 0;
  let known = 0;
  for (const day of dayWindow(nowMs)) {
    const c = data.daily?.[id]?.[day];
    if (!c) continue;
    ok += c[0] + c[1];
    known += c[0] + c[1] + c[2];
  }
  return known === 0 ? null : ok / known;
}

// ---------------------------------------------------------------------------------------------------------------
// Commit rule

/** Commit the data file on a state change, when it was never committed, or when the last commit is an hour old. */
export function shouldCommit({ changed, committedAt, nowMs }) {
  if (changed) return true;
  if (!committedAt) return true;
  return nowMs - Date.parse(committedAt) >= COMMIT_EVERY_MS;
}
