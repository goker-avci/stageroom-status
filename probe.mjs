#!/usr/bin/env node
// Probes the public Stageroom addresses once and records the result in data/status.json.
//
//   node probe.mjs                 probe and record
//   node probe.mjs --seed-only     only merge the published copy (see below) into data/status.json, no probe
//
// Environment:
//   STATUS_SEED_URL   the published status.json (default https://status.stage-room.com/status.json). The workflow
//                     commits the data file at most once an hour, so between commits the newest data lives in the
//                     published site; it is read first and used when it is newer than the repository copy.
//   GITHUB_OUTPUT     when set (GitHub Actions), "changed=" and "commit=" are written to it.
//
// Safe to run late or twice: the result is filed under its 5-minute slot, and a second run in the same slot replaces
// the first. A runner whose own network is down records "unknown", never an outage (see CONTROL_URLS in lib/core.mjs).

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyRunnerRule,
  COMPONENTS,
  CONTROL_URLS,
  decideState,
  isValidData,
  pickNewer,
  recordRun,
  responseOk,
  RETRY_DELAY_MS,
  shouldCommit,
  TIMEOUT_MS,
  normalize,
} from './lib/core.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DATA_FILE = join(ROOT, 'data', 'status.json');
const SEED_URL = process.env.STATUS_SEED_URL ?? 'https://status.stage-room.com/status.json';
const USER_AGENT = 'stageroom-status-probe/1 (+https://status.stage-room.com)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

async function fetchSeed() {
  if (!SEED_URL) return null;
  try {
    const res = await fetch(`${SEED_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(10000), headers: { 'user-agent': USER_AGENT, 'cache-control': 'no-cache' } });
    if (!res.ok) return null;
    const json = await res.json();
    return isValidData(json) ? json : null;
  } catch {
    return null;
  }
}

/** One attempt: { ok, ms }. Network errors and timeouts are failures. */
async function attempt(component) {
  const started = performance.now();
  try {
    const res = await fetch(`${component.url}`, {
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': USER_AGENT, 'cache-control': 'no-cache', accept: component.expect === 'health' ? 'application/json' : 'text/html' },
    });
    const body = await res.text();
    const ms = Math.round(performance.now() - started);
    return { ok: responseOk(component.expect, res.status, res.headers.get('content-type'), body), ms, status: res.status };
  } catch (err) {
    return { ok: false, ms: Math.round(performance.now() - started), error: err?.name || 'error' };
  }
}

async function probeComponent(component) {
  const first = await attempt(component);
  const attempts = [first];
  if (!first.ok) {
    await sleep(RETRY_DELAY_MS);
    attempts.push(await attempt(component));
  }
  return { ...decideState(attempts), attempts };
}

/** True when at least one neutral endpoint answers at all (any HTTP status below 500). */
async function controlReachable() {
  const results = await Promise.all(
    CONTROL_URLS.map(async (url) => {
      try {
        const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(10000), headers: { 'user-agent': USER_AGENT } });
        await res.arrayBuffer().catch(() => {});
        return res.status < 500;
      } catch {
        return false;
      }
    }),
  );
  return results.some(Boolean);
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function main() {
  const seedOnly = process.argv.includes('--seed-only');
  const local = readJson(DATA_FILE);
  const seed = await fetchSeed();
  const picked = pickNewer(local, seed);
  const source = seed && picked === seed ? 'published copy' : 'repository';
  let data = normalize(picked);

  if (seedOnly) {
    mkdirSync(dirname(DATA_FILE), { recursive: true });
    writeFileSync(DATA_FILE, JSON.stringify(data) + '\n');
    console.log(`Data taken from the ${source}; no probe run.`);
    output('changed', 'false');
    output('commit', 'false');
    return;
  }

  const atMs = Date.now();
  const entries = await Promise.all(COMPONENTS.map(async (c) => [c.id, await probeComponent(c)]));
  let results = Object.fromEntries(entries);
  let controlOk = null;
  if (Object.values(results).some((r) => r.state === 'down')) controlOk = await controlReachable();
  results = applyRunnerRule(results, controlOk);

  const recorded = recordRun(data, results, atMs);
  data = recorded.data;
  const commit = shouldCommit({ changed: recorded.changed, committedAt: data.committedAt, nowMs: atMs });
  if (commit) data.committedAt = new Date(atMs).toISOString();

  mkdirSync(dirname(DATA_FILE), { recursive: true });
  writeFileSync(DATA_FILE, JSON.stringify(data) + '\n');

  for (const c of COMPONENTS) {
    const r = results[c.id];
    const tries = r.attempts.map((a) => (a.ok ? `ok ${a.ms} ms` : `failed${a.status ? ` (${a.status})` : a.error ? ` (${a.error})` : ''} ${a.ms} ms`)).join(', then ');
    console.log(`${c.id.padEnd(5)} ${r.state.padEnd(8)} ${tries}`);
  }
  if (controlOk !== null) console.log(`control: ${controlOk ? 'reachable, so the failures are recorded as down' : 'not reachable, so failures are recorded as unknown'}`);
  console.log(`started from the ${source}; state changed: ${recorded.changed}; commit: ${commit}`);
  output('changed', String(recorded.changed));
  output('commit', String(commit));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
