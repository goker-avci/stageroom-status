import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyRunnerRule,
  availability,
  componentDays,
  dayLevel,
  dayWindow,
  decideState,
  decodeEntry,
  emptyData,
  estimatedDownMinutes,
  overallState,
  pickNewer,
  recordRun,
  responseOk,
  shouldCommit,
  slotKey,
  SLOW_MS,
  windowAvailability,
} from '../lib/core.mjs';

const T0 = Date.parse('2026-11-27T10:03:20Z');
const all = (state, ms = 300) => ({ site: { state, ms }, app: { state, ms }, pair: { state, ms } });

test('state: fast first answer is up, slow first answer is degraded', () => {
  assert.equal(decideState([{ ok: true, ms: 250 }]).state, 'up');
  assert.equal(decideState([{ ok: true, ms: SLOW_MS }]).state, 'up');
  assert.equal(decideState([{ ok: true, ms: SLOW_MS + 1 }]).state, 'degraded');
});

test('state: one retry needed is degraded, two failures are down', () => {
  const retried = decideState([{ ok: false, ms: 15000 }, { ok: true, ms: 200 }]);
  assert.deepEqual(retried, { state: 'degraded', ms: 200, retried: true });
  const down = decideState([{ ok: false, ms: 40 }, { ok: false, ms: 40 }]);
  assert.deepEqual(down, { state: 'down', ms: null, retried: true });
  assert.equal(decideState([]).state, 'unknown');
});

test('response check: health wants ok:true JSON, pages want HTML naming Stageroom', () => {
  assert.equal(responseOk('health', 200, 'application/json', '{"ok":true,"build":"x","time":1}'), true);
  assert.equal(responseOk('health', 503, 'application/json', '{"ok":false,"failing":["d1"]}'), false);
  assert.equal(responseOk('health', 200, 'application/json', '{"ok":false}'), false);
  assert.equal(responseOk('health', 200, 'text/html', '<html>error</html>'), false);
  assert.equal(responseOk('html', 200, 'text/html; charset=utf-8', '<!doctype html><html lang="en"><title>Stageroom</title>'), true);
  assert.equal(responseOk('html', 200, 'text/html', '<html><body>Cloudflare error</body></html>'), false);
  assert.equal(responseOk('html', 200, 'application/json', '{"Stageroom":1}'), false);
  assert.equal(responseOk('html', 404, 'text/html', '<html>Stageroom</html>'), false);
});

test('runner offline: a down component becomes unknown only when the control request failed too', () => {
  const results = { site: { state: 'down', ms: null }, app: { state: 'up', ms: 200 }, pair: { state: 'down', ms: null } };
  assert.deepEqual(applyRunnerRule(results, true), results);
  assert.deepEqual(applyRunnerRule(results, null), results);
  const offline = applyRunnerRule(results, false);
  assert.equal(offline.site.state, 'unknown');
  assert.equal(offline.pair.state, 'unknown');
  assert.equal(offline.app.state, 'up');
});

test('overall state: down beats unknown beats degraded beats up', () => {
  assert.equal(overallState({ site: 'up', app: 'up', pair: 'up' }), 'up');
  assert.equal(overallState({ site: 'up', app: 'degraded', pair: 'up' }), 'degraded');
  assert.equal(overallState({ site: 'unknown', app: 'degraded', pair: 'up' }), 'unknown');
  assert.equal(overallState({ site: 'unknown', app: 'down', pair: 'up' }), 'down');
  assert.equal(overallState({ site: 'up', app: 'up' }), 'unknown');
});

test('slots: 5-minute buckets in UTC', () => {
  assert.equal(slotKey(T0), '2026-11-27T10:00Z');
  assert.equal(slotKey(Date.parse('2026-11-27T10:05:00Z')), '2026-11-27T10:05Z');
  assert.equal(slotKey(Date.parse('2026-11-27T23:59:59Z')), '2026-11-27T23:55Z');
});

test('record: first run sets current state and counts the day', () => {
  const { data, changed } = recordRun(emptyData(), all('up', 321), T0);
  assert.equal(changed, true);
  assert.equal(data.components.app.state, 'up');
  assert.equal(data.components.app.ms, 321);
  assert.equal(data.components.app.since, new Date(T0).toISOString());
  assert.equal(data.recent.length, 1);
  assert.equal(data.recent[0].s, 'uuu');
  assert.deepEqual(data.daily.site['2026-11-27'], [1, 0, 0, 0]);
  assert.equal(data.lastStateChange, null);
});

test('record: idempotent within a slot (run twice → counted once, newest wins)', () => {
  let { data } = recordRun(emptyData(), all('up'), T0);
  ({ data } = recordRun(data, all('up'), T0 + 30_000));
  assert.equal(data.recent.length, 1);
  assert.deepEqual(data.daily.app['2026-11-27'], [1, 0, 0, 0]);
  ({ data } = recordRun(data, { ...all('up'), app: { state: 'down', ms: null } }, T0 + 60_000));
  assert.equal(data.recent.length, 1);
  assert.deepEqual(data.daily.app['2026-11-27'], [0, 0, 1, 0]);
  assert.deepEqual(data.daily.site['2026-11-27'], [1, 0, 0, 0]);
  assert.equal(decodeEntry(data.recent[0]).states.app, 'down');
});

test('record: a state change is reported and remembered; no change is not', () => {
  let r = recordRun(emptyData(), all('up'), T0);
  r = recordRun(r.data, all('up'), T0 + 5 * 60_000);
  assert.equal(r.changed, false);
  assert.equal(r.data.components.site.since, new Date(T0).toISOString());
  const at = T0 + 10 * 60_000;
  r = recordRun(r.data, { ...all('up'), app: { state: 'down', ms: null } }, at);
  assert.equal(r.changed, true);
  assert.deepEqual(r.data.lastStateChange, { component: 'app', from: 'up', to: 'down', at: new Date(at).toISOString() });
  assert.equal(r.data.components.app.since, new Date(at).toISOString());
  assert.equal(r.data.components.app.ms, null);
});

test('record: a late run fills its own slot; a run older than the newest never overwrites the current state', () => {
  let r = recordRun(emptyData(), all('up'), T0 + 60 * 60_000);
  r = recordRun(r.data, all('down'), T0);
  assert.equal(r.changed, false);
  assert.equal(r.data.components.site.state, 'up');
  assert.equal(r.data.recent.length, 2);
  assert.equal(r.data.recent[0].t, '2026-11-27T10:00Z');
  assert.deepEqual(r.data.daily.site['2026-11-27'], [1, 0, 1, 0]);
});

test('record: keeps 24 hours of probes and 90 days of daily counts', () => {
  let r = recordRun(emptyData(), all('up'), Date.parse('2026-08-01T12:00:00Z'));
  r = recordRun(r.data, all('up'), Date.parse('2026-11-26T09:00:00Z'));
  r = recordRun(r.data, all('degraded'), T0);
  assert.deepEqual(r.data.recent.map((e) => e.t), ['2026-11-27T10:00Z']);
  assert.equal(r.data.daily.site['2026-08-01'], undefined);
  assert.deepEqual(r.data.daily.site['2026-11-26'], [1, 0, 0, 0]);
  assert.deepEqual(r.data.daily.site['2026-11-27'], [0, 1, 0, 0]);
});

test('90-day window: 90 UTC days ending today, oldest first', () => {
  const days = dayWindow(T0);
  assert.equal(days.length, 90);
  assert.equal(days[89], '2026-11-27');
  assert.equal(days[0], '2026-08-30');
  assert.equal(new Set(days).size, 90);
  assert.equal(dayWindow(Date.parse('2026-03-29T00:30:00Z'))[88], '2026-03-28');
});

test('daily roll-up: availability ignores unknown, level by estimated downtime', () => {
  assert.equal(availability(null), null);
  assert.equal(availability([0, 0, 0, 5]), null);
  assert.equal(availability([270, 10, 8, 0]), 280 / 288);
  assert.equal(dayLevel(null), 'none');
  assert.equal(dayLevel([0, 0, 0, 3]), 'none');
  assert.equal(dayLevel([280, 8, 0, 2]), 'up');
  assert.equal(dayLevel([286, 0, 2, 0]), 'partial'); // 2 of 288 ≈ 10 minutes
  assert.equal(estimatedDownMinutes([286, 0, 2, 0]), 10);
  assert.equal(dayLevel([270, 0, 18, 0]), 'major'); // 18 of 288 = 90 minutes
  assert.equal(dayLevel([10, 0, 2, 0], 60), 'partial'); // today, one hour in: 10 minutes
});

test('component days and window availability', () => {
  const data = emptyData();
  data.daily.app['2026-11-27'] = [19, 0, 1, 0]; // 5% of the 603 minutes so far ≈ 30 minutes
  data.daily.app['2026-11-01'] = [10, 0, 0, 0];
  const days = componentDays(data, 'app', T0);
  assert.equal(days.length, 90);
  assert.equal(days[89].day, '2026-11-27');
  assert.equal(days[89].checks, 20);
  assert.equal(days[89].level, 'partial');
  assert.equal(days.find((d) => d.day === '2026-11-01').level, 'up');
  assert.equal(days[0].level, 'none');
  assert.equal(windowAvailability(data, 'app', T0), 29 / 30);
  assert.equal(windowAvailability(data, 'site', T0), null);
});

test('commit rule: on change, when never committed, or an hour after the last commit', () => {
  const committedAt = new Date(T0).toISOString();
  assert.equal(shouldCommit({ changed: true, committedAt, nowMs: T0 + 1000 }), true);
  assert.equal(shouldCommit({ changed: false, committedAt: null, nowMs: T0 }), true);
  assert.equal(shouldCommit({ changed: false, committedAt, nowMs: T0 + 59 * 60_000 }), false);
  assert.equal(shouldCommit({ changed: false, committedAt, nowMs: T0 + 60 * 60_000 }), true);
});

test('seed: the valid copy with the later updatedAt wins; broken copies are ignored', () => {
  const a = { ...emptyData(), updatedAt: '2026-11-27T10:00:00.000Z' };
  const b = { ...emptyData(), updatedAt: '2026-11-27T10:30:00.000Z' };
  assert.equal(pickNewer(a, b), b);
  assert.equal(pickNewer(b, a), b);
  assert.equal(pickNewer(a, { version: 2 }), a);
  assert.equal(pickNewer(null, b), b);
  assert.deepEqual(pickNewer(null, '<html>'), emptyData());
});
