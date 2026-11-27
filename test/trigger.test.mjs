import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { dispatchRequest, trigger } from '../trigger/src/index.js';

const ENV = { GITHUB_TOKEN: 'tok', GITHUB_REPO: 'goker-avci/stageroom-status', WORKFLOW_FILE: 'probe.yml', WORKFLOW_REF: 'main' };

test('without a token, or with a malformed repository or workflow, nothing is requested', async () => {
  assert.equal(dispatchRequest({ ...ENV, GITHUB_TOKEN: '' }), null);
  assert.equal(dispatchRequest({ ...ENV, GITHUB_REPO: 'https://example.com/x' }), null);
  assert.equal(dispatchRequest({ ...ENV, WORKFLOW_FILE: '../probe.yml' }), null);
  let called = 0;
  assert.equal(await trigger({ ...ENV, GITHUB_TOKEN: undefined }, async () => { called++; }), 'skipped');
  assert.equal(called, 0);
});

test('the request starts the probe workflow on main with the token in the header only', () => {
  const r = dispatchRequest(ENV);
  assert.equal(r.url, 'https://api.github.com/repos/goker-avci/stageroom-status/actions/workflows/probe.yml/dispatches');
  assert.equal(r.init.method, 'POST');
  assert.equal(r.init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(r.init.body), { ref: 'main' });
  assert.ok(!r.url.includes('tok') && !r.init.body.includes('tok'));
});

test('204 is a start; any other answer or a network error is a failure that never throws or logs the token', async () => {
  const logged = []; const orig = console.error; console.error = (...a) => logged.push(a.join(' '));
  try {
    assert.equal(await trigger(ENV, async () => ({ status: 204 })), 'started');
    assert.equal(await trigger(ENV, async () => ({ status: 403 })), 'failed:403');
    assert.equal(await trigger(ENV, async () => { throw new Error('tok leaked?'); }), 'failed:network');
  } finally { console.error = orig; }
  assert.ok(logged.length === 2 && logged.every((l) => !l.includes('tok')));
});

test('the scheduled handler waits for the trigger; the fetch handler says nothing', async () => {
  const waits = [];
  await worker.scheduled({}, { ...ENV, GITHUB_TOKEN: '' }, { waitUntil: (p) => waits.push(p) });
  assert.equal(await waits[0], 'skipped');
  const res = await worker.fetch();
  assert.equal(res.status, 404);
});
