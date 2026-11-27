import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, renderText } from '../lib/html.mjs';
import { isIncidentFile, parseFrontMatter, parseIncident, parseTime, parseUpdates, sortIncidents, visibleIncidents } from '../lib/incidents.mjs';

const NOW = Date.parse('2026-11-27T12:00:00Z');

const FILE = `---
title: The panel does not load
title.tr: Panel açılmıyor
started: 2026-11-27 10:05
resolved:
state: identified
affected: app, pair
---
Some screens may show an old program.

2026-11-27 10:12 · We are looking into it.

2026-11-27 10:31 · We found the cause.
A fix is being deployed.
`;

test('front matter: keys, values, quoted values, body', () => {
  const { meta, body } = parseFrontMatter('---\ntitle: "A: b"\nstate: resolved\n---\nHello');
  assert.deepEqual(meta, { title: 'A: b', state: 'resolved' });
  assert.equal(body, 'Hello');
  assert.deepEqual(parseFrontMatter('No front matter').meta, {});
  assert.equal(parseFrontMatter('﻿---\r\ntitle: x\r\n---\r\nb').meta.title, 'x');
});

test('times: UTC by default, Z and offsets honoured, nonsense rejected', () => {
  assert.equal(parseTime('2026-11-27 10:05'), '2026-11-27T10:05:00.000Z');
  assert.equal(parseTime('2026-11-27T10:05Z'), '2026-11-27T10:05:00.000Z');
  assert.equal(parseTime('2026-11-27 13:05 +03:00'), '2026-11-27T10:05:00.000Z');
  assert.equal(parseTime('2026-11-27 10:05 UTC'), '2026-11-27T10:05:00.000Z');
  assert.equal(parseTime('2026-11-27'), '2026-11-27T00:00:00.000Z');
  assert.equal(parseTime('2026-02-30 10:00'), null);
  assert.equal(parseTime('2026-11-27 25:00'), null);
  assert.equal(parseTime('yesterday'), null);
  assert.equal(parseTime(''), null);
});

test('updates: dated paragraphs, newest first, summary kept, separators accepted', () => {
  const { summary, updates } = parseUpdates('Intro.\n\n## 2026-11-27 10:12 UTC\nFirst.\n\n- 2026-11-27 10:40: Second\nmore\n\n2026-11-27 11:00 — Third');
  assert.equal(summary, 'Intro.');
  assert.deepEqual(updates.map((u) => u.at.slice(11, 16)), ['11:00', '10:40', '10:12']);
  assert.equal(updates[1].text, 'Second\nmore');
  assert.equal(updates[2].text, 'First.');
  assert.equal(updates[0].text, 'Third');
});

test('incident: parsed fields', () => {
  const { incident, warnings } = parseIncident('2026-11-27-panel.md', FILE);
  assert.deepEqual(warnings, []);
  assert.equal(incident.id, '2026-11-27-panel');
  assert.equal(incident.title, 'The panel does not load');
  assert.deepEqual(incident.titles, { tr: 'Panel açılmıyor' });
  assert.equal(incident.started, '2026-11-27T10:05:00.000Z');
  assert.equal(incident.resolved, null);
  assert.equal(incident.state, 'identified');
  assert.deepEqual(incident.affected, ['app', 'pair']);
  assert.equal(incident.draft, false);
  assert.equal(incident.summary, 'Some screens may show an old program.');
  assert.equal(incident.updates.length, 2);
  assert.equal(incident.updates[0].text, 'We found the cause.\nA fix is being deployed.');
});

test('incident: mistakes become warnings with fallbacks, never a failure', () => {
  const { incident, warnings } = parseIncident('x.md', '---\nstarted: soon\nstate: broken\naffected: app, database\nresolved: later\n---\n2026-11-27 10:00 · Something.');
  assert.equal(incident.title, 'x');
  assert.equal(incident.started, '2026-11-27T10:00:00.000Z');
  assert.equal(incident.state, 'investigating');
  assert.equal(incident.resolved, null);
  assert.deepEqual(incident.affected, ['app']);
  assert.equal(warnings.length, 5);
});

test('incident: resolved time implies resolved state; resolved state without time uses the latest update', () => {
  const a = parseIncident('a.md', '---\ntitle: A\nstarted: 2026-11-27 10:00\nresolved: 2026-11-27 11:00\nstate: monitoring\n---\n').incident;
  assert.equal(a.state, 'resolved');
  const b = parseIncident('b.md', '---\ntitle: B\nstarted: 2026-11-27 10:00\nstate: resolved\n---\n2026-11-27 10:40 · Done.\n\n2026-11-27 10:20 · Looking.').incident;
  assert.equal(b.resolved, '2026-11-27T10:40:00.000Z');
});

test('ordering: ongoing first, then newest started first; drafts and old resolved ones hidden', () => {
  const mk = (id, started, resolved, extra = '') =>
    parseIncident(`${id}.md`, `---\ntitle: ${id}\nstarted: ${started}\nresolved: ${resolved}\n${extra}---\n`).incident;
  const list = [
    mk('old-resolved', '2026-07-01 10:00', '2026-07-01 11:00'),
    mk('resolved-recent', '2026-11-20 10:00', '2026-11-20 11:00'),
    mk('resolved-newer', '2026-11-25 10:00', '2026-11-25 10:30'),
    mk('ongoing-older', '2026-11-26 09:00', ''),
    mk('ongoing-newer', '2026-11-27 09:00', ''),
    mk('draft', '2026-11-27 11:00', '', 'draft: true\n'),
  ];
  assert.deepEqual(sortIncidents(list).map((i) => i.id), ['draft', 'ongoing-newer', 'ongoing-older', 'resolved-newer', 'resolved-recent', 'old-resolved']);
  assert.deepEqual(visibleIncidents(list, NOW).map((i) => i.id), ['ongoing-newer', 'ongoing-older', 'resolved-newer', 'resolved-recent']);
});

test('incident files: markdown only, not the README or templates', () => {
  assert.equal(isIncidentFile('2026-11-27-x.md'), true);
  assert.equal(isIncidentFile('README.md'), false);
  assert.equal(isIncidentFile('_template.md'), false);
  assert.equal(isIncidentFile('notes.txt'), false);
});

test('escaping: incident text never becomes HTML', () => {
  assert.equal(escapeHtml(`<script>alert("x")</script> & 'y'`), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;');
  const html = renderText('Line <b>one</b>\nline two\n\n<img src=x onerror=alert(1)>');
  assert.equal(html, '<p>Line &lt;b&gt;one&lt;/b&gt;<br>line two</p><p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(renderText('**Fixed.** See [the docs](https://stage-room.com/en/).'), '<p><strong>Fixed.</strong> See <a href="https://stage-room.com/en/">the docs</a>.</p>');
  assert.equal(renderText('[bad](javascript:alert(1))'), '<p>[bad](javascript:alert(1))</p>');
  const quoted = renderText('[x](https://a.b/"onmouseover="y)');
  assert.ok(!/"onmouseover|\sonmouseover/.test(quoted), quoted); // quotes stay entities inside the attribute
});
