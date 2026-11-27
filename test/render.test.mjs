import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyData, recordRun } from '../lib/core.mjs';
import { LANGS, STRINGS } from '../lib/i18n.mjs';
import { parseIncident } from '../lib/incidents.mjs';
import { CSP, formatPercent, render404, renderPage } from '../lib/render.mjs';

const NOW = Date.parse('2026-11-27T10:03:00Z');

function sample() {
  return recordRun(emptyData(), { site: { state: 'up', ms: 300 }, app: { state: 'down', ms: null }, pair: { state: 'degraded', ms: 5200 } }, NOW).data;
}

test('strings: every language has exactly the English keys; no exclamation marks', () => {
  const keys = Object.keys(STRINGS.en).sort();
  for (const lang of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[lang]).sort(), keys, lang);
    for (const [k, v] of Object.entries(STRINGS[lang])) assert.ok(!/!/.test(v), `${lang}.${k} has "!"`);
  }
});

test('page: no inline script, no inline style, CSP meta first in head, hreflang for all languages', () => {
  for (const lang of LANGS) {
    const html = renderPage(lang, sample(), [], NOW);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), `${lang}: inline script`);
    assert.ok(!/<style/i.test(html), `${lang}: style element`);
    assert.ok(!/\sstyle=/i.test(html), `${lang}: style attribute`);
    assert.ok(!/\son[a-z]+=/i.test(html), `${lang}: event handler attribute`);
    assert.ok(html.includes(`<html lang="${lang}"`));
    const headStart = html.indexOf('<head>');
    const firstTag = html.slice(headStart + 6).match(/<(meta|link|script|title)[^>]*>/g).slice(0, 2).join('');
    assert.ok(firstTag.includes('Content-Security-Policy'), `${lang}: CSP is not among the first tags`);
    for (const l of LANGS) assert.ok(html.includes(`hreflang="${l}"`));
    assert.ok(html.includes('hreflang="x-default"'));
    assert.ok(!/noindex/.test(html));
  }
});

test('page: states are written in words, not colour alone', () => {
  const html = renderPage('en', sample(), [], NOW);
  assert.match(html, /Some systems are not working/);
  assert.match(html, /<span class="c-name">Website<\/span>: <span class="c-state">working<\/span>, checked <time datetime="2026-11-27T10:03:00.000Z" data-age>27 Nov 2026, 10:03 UTC<\/time>/);
  assert.match(html, /<span class="c-state">not working<\/span>/);
  assert.match(html, /<span class="c-state">slow<\/span>/);
  const tr = renderPage('tr', sample(), [], NOW);
  assert.match(tr, /<span class="c-name">Web sitesi<\/span>: <span class="c-state">çalışıyor<\/span>, <time[^>]*>[^<]*<\/time> kontrol edildi/);
});

test('page: incident text is escaped; per-language title override; English body marked lang="en"', () => {
  const { incident } = parseIncident(
    'x.md',
    '---\ntitle: <b>Panel</b> down\ntitle.de: Panel <i>aus</i>\nstarted: 2026-11-27 10:00\n---\n2026-11-27 10:05 · <script>alert(1)</script>',
  );
  const en = renderPage('en', sample(), [incident], NOW);
  assert.ok(en.includes('&lt;b&gt;Panel&lt;/b&gt; down'));
  assert.ok(en.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!en.includes('<script>alert'));
  const de = renderPage('de', sample(), [incident], NOW);
  assert.ok(de.includes('Panel &lt;i&gt;aus&lt;/i&gt;'));
  assert.ok(de.includes('class="incident-body" lang="en"'));
  const fr = renderPage('fr', sample(), [incident], NOW);
  assert.ok(fr.includes('<h3 lang="en">&lt;b&gt;Panel&lt;/b&gt; down</h3>'));
});

test('page: the live check only targets the two Stageroom hosts the CSP allows', () => {
  const html = renderPage('en', sample(), [], NOW);
  const urls = [...html.matchAll(/data-live-url="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(urls, ['https://stage-room.com/favicon-16x16.png', 'https://app.stage-room.com/favicon-16x16.png']);
  for (const u of urls) assert.ok(CSP.includes(new URL(u).origin));
  assert.match(CSP, /script-src 'self'/);
  assert.match(CSP, /style-src 'self'/);
});

test('page: works without any data yet', () => {
  const html = renderPage('es', emptyData(), [], NOW);
  assert.match(html, /Estado actual desconocido/);
  assert.match(html, /aún sin comprobar/);
  assert.match(html, /Aún sin datos/);
});

test('404 page: absolute asset paths and no inline code', () => {
  const html = render404();
  assert.ok(html.includes('href="/assets/style.css"'));
  assert.ok(!/<script/i.test(html));
  assert.ok(!/\sstyle=/i.test(html));
});

test('percent: two decimals, rounded down', () => {
  assert.equal(formatPercent('en', 0.99999), '99.99%');
  assert.equal(formatPercent('en', 1), '100.00%');
  assert.equal(formatPercent('tr', 0.995), '%99,50');
});
