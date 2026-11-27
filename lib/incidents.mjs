// Incident files: incidents/*.md with a small front matter block and dated updates in the body.
//
// ---
// title: The panel does not load
// title.tr: Panel açılmıyor            (optional, one line per language: de, fr, tr, es)
// started: 2026-11-27 10:05            (UTC unless the time carries Z or an offset such as +03:00)
// resolved:                            (empty while it is ongoing)
// state: investigating                 (investigating | identified | monitoring | resolved)
// affected: app, pair                  (component ids: site, app, pair)
// draft: true                          (optional; a draft never reaches the page)
// ---
// 2026-11-27 10:20 · We are looking into reports that the panel does not load.
//
// 2026-11-27 10:45 · The cause is found and a fix is being deployed.
//
// Parsing is forgiving on purpose: an operator may write this from a phone during an outage, so a mistake becomes a
// build warning and the incident is still shown with a sensible fallback, never a failed page build.

import { COMPONENT_IDS, DAYS } from './core.mjs';

export const INCIDENT_STATES = ['investigating', 'identified', 'monitoring', 'resolved'];
export const TITLE_LANGS = ['de', 'fr', 'tr', 'es'];

/** Splits "---\nkey: value\n---\nbody" into { meta, body }. Without front matter, meta is empty. */
export function parseFrontMatter(text) {
  const src = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = src.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!m) return { meta: {}, body: src.trim() };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^\s*([A-Za-z][\w.-]*)\s*:\s*(.*?)\s*$/);
    if (!kv) continue;
    let value = kv[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    meta[kv[1].toLowerCase()] = value;
  }
  return { meta, body: src.slice(m[0].length).trim() };
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(Z|UTC|GMT|[+-]\d{2}:?\d{2})?$/i;

/** "2026-11-27 10:05" (UTC), "2026-11-27T10:05Z", "2026-11-27 13:05 +03:00" → ISO string; anything else → null. */
export function parseTime(value) {
  const s = String(value ?? '').trim();
  const m = s.match(DATE_RE);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', sec = '0', zone] = m;
  let offsetMin = 0;
  if (zone && /^[+-]/.test(zone)) {
    const z = zone.replace(':', '');
    offsetMin = (z[0] === '-' ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5)));
  }
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +sec) - offsetMin * 60000;
  const check = new Date(ms + offsetMin * 60000);
  if (Number.isNaN(ms) || check.getUTCDate() !== +d || check.getUTCMonth() !== +mo - 1 || +h > 23 || +mi > 59) return null;
  return new Date(ms).toISOString();
}

const UPDATE_RE = /^(?:#{1,6}\s*|[-*]\s*)?(\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*(?:Z|UTC|GMT|[+-]\d{2}:?\d{2}))?)\s*(?:[·:|—–-]\s*)?(.*)$/i;

/**
 * The body as { summary, updates }: a line that starts with a date (optionally after "## " or "- ") begins an
 * update; the text after the date and an optional separator (· : | — -), plus the following lines, is its text.
 * Text before the first dated line is the summary. Updates are returned newest first.
 */
export function parseUpdates(body) {
  const lines = String(body ?? '').split('\n');
  const summary = [];
  const updates = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(UPDATE_RE);
    const at = m ? parseTime(m[1]) : null;
    if (at) {
      current = { at, lines: m[2] ? [m[2]] : [] };
      updates.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      summary.push(line);
    }
  }
  return {
    summary: summary.join('\n').trim(),
    updates: updates
      .map((u) => ({ at: u.at, text: u.lines.join('\n').trim() }))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)),
  };
}

function isTrue(v) {
  return /^(true|yes|1)$/i.test(String(v ?? '').trim());
}

/** One file → an incident object plus `warnings` (strings) for anything that needed a fallback. */
export function parseIncident(fileName, text) {
  const { meta, body } = parseFrontMatter(text);
  const warnings = [];
  const id = String(fileName).replace(/\.md$/i, '');
  const { summary, updates } = parseUpdates(body);

  const title = meta.title || id;
  if (!meta.title) warnings.push(`${fileName}: no title, using the file name`);
  const titles = {};
  for (const lang of TITLE_LANGS) if (meta[`title.${lang}`]) titles[lang] = meta[`title.${lang}`];

  let started = parseTime(meta.started);
  if (!started) {
    started = updates.length ? updates[updates.length - 1].at : null;
    warnings.push(`${fileName}: "started" is missing or not a date like 2026-11-27 10:05${started ? ', using the first update' : ''}`);
  }
  let resolved = meta.resolved ? parseTime(meta.resolved) : null;
  if (meta.resolved && !resolved) warnings.push(`${fileName}: "resolved" is not a date like 2026-11-27 10:05, treating the incident as ongoing`);

  let state = String(meta.state || '').trim().toLowerCase();
  if (!INCIDENT_STATES.includes(state)) {
    if (state) warnings.push(`${fileName}: unknown state "${meta.state}", use one of ${INCIDENT_STATES.join(', ')}`);
    state = resolved ? 'resolved' : 'investigating';
  }
  if (state === 'resolved' && !resolved) resolved = updates.length ? updates[0].at : started;
  if (resolved && state !== 'resolved') state = 'resolved';

  const affected = [];
  for (const part of String(meta.affected || meta.components || '').split(/[,\s]+/).filter(Boolean)) {
    const c = part.toLowerCase();
    if (COMPONENT_IDS.includes(c)) {
      if (!affected.includes(c)) affected.push(c);
    } else warnings.push(`${fileName}: unknown component "${part}", use ${COMPONENT_IDS.join(', ')}`);
  }

  return {
    incident: { id, title, titles, started, resolved, state, affected, draft: isTrue(meta.draft), summary, updates },
    warnings,
  };
}

export function isOngoing(incident) {
  return incident.state !== 'resolved';
}

/** Ongoing first, then by start time, newest first; an incident without a start time sorts as the newest. */
export function sortIncidents(list) {
  const t = (i) => (i.started ? Date.parse(i.started) : Infinity);
  return [...list].sort((a, b) => {
    if (isOngoing(a) !== isOngoing(b)) return isOngoing(a) ? -1 : 1;
    const d = t(b) - t(a);
    return d !== 0 ? d : a.id < b.id ? -1 : 1;
  });
}

/** Not drafts; ongoing ones always, resolved ones when they ended within the last 90 days. */
export function visibleIncidents(list, nowMs, days = DAYS) {
  const cutoff = nowMs - days * 86400000;
  return sortIncidents(list.filter((i) => !i.draft && (isOngoing(i) || Date.parse(i.resolved) >= cutoff)));
}

/** Which files in incidents/ are incidents: *.md, except README.md and names starting with "_" (templates). */
export function isIncidentFile(name) {
  return /\.md$/i.test(name) && !/^readme\.md$/i.test(name) && !name.startsWith('_');
}
