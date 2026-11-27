#!/usr/bin/env node
// Renders the static site into site/ from data/status.json and incidents/*.md:
//   site/index.html (English), site/{de,fr,tr,es}/index.html, site/404.html, site/robots.txt, site/sitemap.xml,
//   site/CNAME, site/status.json (the data, also read back by the next probe run), and static/ copied as is.
// An incident file with a mistake is still shown (with a fallback) and reported as a warning, so a typo made from a
// phone during an outage never stops the page from being published.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from './lib/core.mjs';
import { LANGS, langPath } from './lib/i18n.mjs';
import { isIncidentFile, parseIncident, visibleIncidents } from './lib/incidents.mjs';
import { render404, renderPage, renderRobots, renderSitemap } from './lib/render.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = join(ROOT, 'site');

function readData() {
  try {
    return normalize(JSON.parse(readFileSync(join(ROOT, 'data', 'status.json'), 'utf8')));
  } catch {
    return normalize(null);
  }
}

function readIncidents(dir = join(ROOT, 'incidents')) {
  const incidents = [];
  const warnings = [];
  if (!existsSync(dir)) return { incidents, warnings };
  for (const name of readdirSync(dir).filter(isIncidentFile).sort()) {
    const parsed = parseIncident(name, readFileSync(join(dir, name), 'utf8'));
    incidents.push(parsed.incident);
    warnings.push(...parsed.warnings);
  }
  return { incidents, warnings };
}

function write(rel, content) {
  const file = join(OUT, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function main() {
  const nowMs = Date.now();
  const data = readData();
  const { incidents, warnings } = readIncidents();
  const visible = visibleIncidents(incidents, nowMs);

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  cpSync(join(ROOT, 'static'), OUT, { recursive: true });

  for (const lang of LANGS) write(`${langPath(lang)}index.html`, renderPage(lang, data, visible, nowMs));
  write('404.html', render404());
  write('robots.txt', renderRobots());
  write('sitemap.xml', renderSitemap(nowMs));
  write('CNAME', 'status.stage-room.com\n');
  write('status.json', JSON.stringify(data) + '\n');

  for (const w of warnings) console.log(process.env.GITHUB_ACTIONS ? `::warning::${w}` : `warning: ${w}`);
  console.log(`Built ${LANGS.length} languages, ${visible.length} incident(s) shown, data from ${data.updatedAt || 'no run yet'}.`);
}

main();
