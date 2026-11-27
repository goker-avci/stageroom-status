// Renders the static pages from the data file and the incidents. Every value that comes from data or an incident
// file goes through escapeHtml (or renderText); no inline script, no inline style, no style attribute, so the CSP
// meta can forbid both. Times are printed in UTC; site.js turns the "checked" times into "3 minutes ago".

import {
  COMPONENT_IDS,
  componentDays,
  overallState,
  windowAvailability,
} from './core.mjs';
import { escapeHtml, renderText } from './html.mjs';
import { DEFAULT_LANG, LANGS, langPath, STRINGS, t } from './i18n.mjs';
import { isOngoing } from './incidents.mjs';

export const SITE_ORIGIN = 'https://status.stage-room.com';
export const CONTACT = 'contact@stage-room.com';
export const MAIN_SITE = 'https://stage-room.com';

/**
 * The live check: a small static image that both hosts serve from their static assets (the favicon PNG, 502 bytes,
 * no Cross-Origin-Resource-Policy header), loaded with a cache-busting query.
 */
export const LIVE_TARGETS = [
  { host: 'stage-room.com', url: 'https://stage-room.com/favicon-16x16.png' },
  { host: 'app.stage-room.com', url: 'https://app.stage-room.com/favicon-16x16.png' },
];

export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' https://stage-room.com https://app.stage-room.com",
  "connect-src 'none'",
  "font-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  'upgrade-insecure-requests',
].join('; ');

const INTL = { en: 'en-GB', de: 'de-DE', fr: 'fr-FR', tr: 'tr-TR', es: 'es-ES' };

// Lucide icons (ISC licence), 2px stroke, round caps: the same set as stage-room.com.
const ICON_PATHS = {
  up: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  degraded: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  down: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  unknown: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  checking: '<path d="M21 12a9 9 0 1 1-6.22-8.56"/>',
};
const INCIDENT_ICON = { investigating: 'down', identified: 'degraded', monitoring: 'unknown', resolved: 'up' };

export function icon(name, cls = '') {
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name]}</svg>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Formatting

export function formatTime(lang, iso) {
  const f = new Intl.DateTimeFormat(INTL[lang], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  });
  return `${f.format(new Date(iso))} UTC`;
}

export function formatDay(lang, day) {
  return new Intl.DateTimeFormat(INTL[lang], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

/** Two decimals, rounded down so 99.999% never reads 100.00%. */
export function formatPercent(lang, share) {
  const floored = Math.floor(share * 10000 + 1e-6) / 10000;
  return new Intl.NumberFormat(INTL[lang], { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(floored);
}

function formatNumber(lang, n) {
  return new Intl.NumberFormat(INTL[lang]).format(n);
}

function timeEl(lang, iso, relative = false) {
  if (!iso) return '';
  return `<time datetime="${escapeHtml(iso)}"${relative ? ' data-age' : ''}>${escapeHtml(formatTime(lang, iso))}</time>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Pieces

function head(lang, { prefix, root, title }) {
  const alternates = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE_ORIGIN}/${langPath(l)}">`).join('');
  const canonical = `${SITE_ORIGIN}/${langPath(lang)}`;
  return `<!doctype html>
<html lang="${lang}" dir="ltr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(t(lang, 'metaDescription'))}">
<link rel="canonical" href="${canonical}">
${alternates}<link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Stageroom">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(t(lang, 'metaDescription'))}">
<meta property="og:url" content="${canonical}">
<link rel="icon" href="${prefix}favicon.svg" type="image/svg+xml">
<link rel="icon" href="${prefix}favicon.ico" sizes="32x32">
<link rel="apple-touch-icon" href="${prefix}apple-touch-icon.png">
<link rel="stylesheet" href="${prefix}assets/style.css">
${root ? `<script src="${prefix}assets/lang.js"></script>\n` : ''}<script src="${prefix}assets/site.js" defer></script>
</head>`;
}

function header(lang, prefix, langLinks = true) {
  const logo = `<picture><source srcset="${prefix}assets/logo-color-reverse.svg" media="(prefers-color-scheme: dark)"><img class="logo" src="${prefix}assets/logo-color.svg" width="126" height="28" alt="Stageroom"></picture>`;
  const menu = langLinks
    ? `<nav class="langs" aria-label="${escapeHtml(t(lang, 'langMenu'))}"><ul>${LANGS.map((l) => {
        const href = l === DEFAULT_LANG ? prefix || './' : `${prefix}${l}/`;
        const current = l === lang ? ' aria-current="page"' : '';
        return `<li><a href="${href}" hreflang="${l}" lang="${l}"${current}>${escapeHtml(STRINGS[l].langName)}</a></li>`;
      }).join('')}</ul></nav>`
    : '';
  return `<header class="top"><div class="wrap top-inner"><a class="home" href="${MAIN_SITE}/">${logo}</a>${menu}</div></header>`;
}

function footer(lang) {
  const email = `<a href="mailto:${CONTACT}">${CONTACT}</a>`;
  return `<footer class="foot"><div class="wrap">
<p>${t(lang, 'contact', { email })}</p>
<p><a href="${MAIN_SITE}/${lang === DEFAULT_LANG ? 'en' : lang}/">${escapeHtml(t(lang, 'backLink'))}</a></p>
</div></footer>`;
}

function componentName(lang, id) {
  return t(lang, `component.${id}`);
}

function banner(lang, data) {
  const states = {};
  for (const id of COMPONENT_IDS) states[id] = data.components?.[id]?.state;
  const hasData = Boolean(data.updatedAt);
  const overall = hasData ? overallState(states) : 'unknown';
  const text = hasData ? t(lang, `overallText.${overall}`) : t(lang, 'overallText.none');
  const checked = hasData
    ? `<p class="banner-time">${t(lang, 'lastCheck', { time: timeEl(lang, data.updatedAt, true) })}</p>
<p class="stale" data-stale="${escapeHtml(data.updatedAt)}" hidden>${escapeHtml(t(lang, 'stale'))}</p>`
    : '';
  return `<section class="banner banner-${overall}" aria-labelledby="overall-title">
${icon(overall, 'banner-icon')}
<div>
<h2 id="overall-title" class="banner-title">${escapeHtml(t(lang, `overall.${overall}`))}</h2>
<p class="banner-text">${escapeHtml(text)}</p>
${checked}
</div>
</section>`;
}

function bars(lang, data, id, nowMs) {
  const days = componentDays(data, id, nowMs);
  const items = days
    .map((d) => {
      const label = d.availability === null
        ? t(lang, 'cellNone', { date: formatDay(lang, d.day) })
        : t(lang, 'cell', { date: formatDay(lang, d.day), pct: formatPercent(lang, d.availability), checks: formatNumber(lang, d.checks) });
      return `<li class="bar bar-${d.level}" title="${escapeHtml(label)}"><span class="sr-only">${escapeHtml(label)}</span></li>`;
    })
    .join('');
  const share = windowAvailability(data, id, nowMs);
  const summary = share === null ? t(lang, 'windowNone') : t(lang, 'windowAvailability', { pct: formatPercent(lang, share) });
  return `<ol class="bars" aria-label="${escapeHtml(t(lang, 'barLabel', { name: componentName(lang, id) }))}">${items}</ol>
<div class="bar-ends" aria-hidden="true"><span><span class="long">${escapeHtml(t(lang, 'barStart'))}</span><span class="short">${escapeHtml(t(lang, 'barStartShort'))}</span></span><span class="window">${escapeHtml(summary)}</span><span>${escapeHtml(t(lang, 'barEnd'))}</span></div>
<p class="sr-only">${escapeHtml(summary)}</p>`;
}

function components(lang, data, nowMs) {
  const items = COMPONENT_IDS.map((id) => {
    const c = data.components?.[id];
    const state = c?.state || 'none';
    const name = componentName(lang, id);
    const line = c
      ? t(lang, 'componentLine', {
          name: `<span class="c-name">${escapeHtml(name)}</span>`,
          state: `<span class="c-state">${escapeHtml(t(lang, `state.${state}`))}</span>`,
          age: timeEl(lang, c.checkedAt, true),
        })
      : `<span class="c-name">${escapeHtml(name)}</span>: <span class="c-state">${escapeHtml(t(lang, 'state.none'))}</span>`;
    const details = [];
    details.push(escapeHtml(t(lang, `componentDesc.${id}`)));
    if (c && c.ms != null && (state === 'up' || state === 'degraded')) details.push(escapeHtml(t(lang, 'responseTime', { ms: formatNumber(lang, c.ms) })));
    if (c && state !== 'up' && c.lastChange) details.push(t(lang, 'since', { time: timeEl(lang, c.since) }));
    return `<li class="component component-${state}">
<h3 class="c-line">${icon(state === 'none' ? 'unknown' : state, 'c-icon')}<span>${line}</span></h3>
<p class="c-details">${details.join(' · ')}</p>
${bars(lang, data, id, nowMs)}
</li>`;
  }).join('\n');
  const legend = ['up', 'partial', 'major', 'none']
    .map((l) => `<li><span class="bar bar-${l} legend-bar" aria-hidden="true"></span>${escapeHtml(t(lang, `legend.${l}`))}</li>`)
    .join('');
  return `<section class="card" aria-labelledby="components-title">
<h2 id="components-title">${escapeHtml(t(lang, 'componentsTitle'))}</h2>
<ul class="components">
${items}
</ul>
<p class="caption">${escapeHtml(t(lang, 'historyTitle'))}. ${escapeHtml(t(lang, 'historyCaption'))}</p>
<ul class="legend">${legend}</ul>
</section>`;
}

function liveCheck(lang) {
  const rows = LIVE_TARGETS.map(
    (target) => `<li class="live-row" data-live-url="${escapeHtml(target.url)}" data-state="checking">
${icon('checking', 'live-i live-i-checking')}${icon('up', 'live-i live-i-ok')}${icon('down', 'live-i live-i-fail')}
<span><span class="live-host">${escapeHtml(target.host)}</span>: <span class="live-result">${escapeHtml(t(lang, 'live.checking'))}</span></span>
</li>`,
  ).join('\n');
  return `<section class="card live" id="live" hidden aria-labelledby="live-title" data-checking="${escapeHtml(t(lang, 'live.checking'))}" data-ok="${escapeHtml(t(lang, 'live.ok'))}" data-fail="${escapeHtml(t(lang, 'live.fail'))}">
<h2 id="live-title">${escapeHtml(t(lang, 'liveTitle'))}</h2>
<p class="muted">${escapeHtml(t(lang, 'liveLead'))}</p>
<ul class="live-list" aria-live="polite">
${rows}
</ul>
<button type="button" class="btn" id="live-again">${escapeHtml(t(lang, 'liveAgain'))}</button>
</section>`;
}

export function incidentTitle(lang, incident) {
  return (lang !== DEFAULT_LANG && incident.titles?.[lang]) || incident.title;
}

function incidentArticle(lang, incident) {
  const meta = [`<span class="badge badge-${incident.state}">${icon(INCIDENT_ICON[incident.state], 'badge-icon')}${escapeHtml(t(lang, `incident.${incident.state}`))}</span>`];
  if (incident.started) meta.push(t(lang, 'incidentStarted', { time: timeEl(lang, incident.started) }));
  if (incident.resolved) meta.push(t(lang, 'incidentResolved', { time: timeEl(lang, incident.resolved) }));
  if (incident.affected.length) meta.push(escapeHtml(t(lang, 'incidentAffects', { list: incident.affected.map((id) => componentName(lang, id)).join(', ') })));
  const updates = incident.updates.length
    ? `<ol class="updates">${incident.updates.map((u) => `<li>${timeEl(lang, u.at)}<div class="update-text">${renderText(u.text)}</div></li>`).join('')}</ol>`
    : '';
  const otherLang = lang !== DEFAULT_LANG ? ' lang="en"' : '';
  const titleLang = lang !== DEFAULT_LANG && !incident.titles?.[lang] ? ' lang="en"' : '';
  return `<article class="incident${isOngoing(incident) ? ' incident-ongoing' : ''}">
<h3${titleLang}>${escapeHtml(incidentTitle(lang, incident))}</h3>
<p class="incident-meta">${meta.join(' <span aria-hidden="true">·</span> ')}</p>
<div class="incident-body"${otherLang}>${renderText(incident.summary)}${updates}</div>
</article>`;
}

function incidentsSection(lang, list) {
  const body = list.length
    ? list.map((i) => incidentArticle(lang, i)).join('\n')
    : `<p class="muted">${escapeHtml(t(lang, 'incidentsEmpty'))}</p>`;
  const note = lang !== DEFAULT_LANG && list.length ? `<p class="caption">${escapeHtml(t(lang, 'incidentsLanguage'))}</p>` : '';
  return `<section class="card" aria-labelledby="incidents-title">
<h2 id="incidents-title">${escapeHtml(t(lang, 'incidentsTitle'))}</h2>
${note}
${body}
</section>`;
}

function howSection(lang) {
  return `<section class="card how" aria-labelledby="how-title">
<h2 id="how-title">${escapeHtml(t(lang, 'howTitle'))}</h2>
<ul>${['how1', 'how2', 'how3', 'how4'].map((k) => `<li>${escapeHtml(t(lang, k))}</li>`).join('')}</ul>
</section>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Pages

/** One language's index.html. `incidents` are the visible ones, already sorted (ongoing first). */
export function renderPage(lang, data, incidents, nowMs) {
  const root = lang === DEFAULT_LANG;
  const prefix = root ? '' : '../';
  const ongoing = incidents.filter(isOngoing);
  const past = incidents.filter((i) => !isOngoing(i));
  return `${head(lang, { prefix, root, title: t(lang, 'htmlTitle') })}
<body>
${header(lang, prefix)}
<main class="wrap" id="main">
<div class="intro">
<p class="eyebrow">${escapeHtml(t(lang, 'eyebrow'))}</p>
<h1>${escapeHtml(t(lang, 'title'))}</h1>
<p class="lead">${escapeHtml(t(lang, 'lead'))}</p>
</div>
${banner(lang, data)}
${ongoing.length ? ongoing.map((i) => incidentArticle(lang, i)).join('\n') : ''}
${components(lang, data, nowMs)}
${liveCheck(lang)}
${incidentsSection(lang, past)}
${howSection(lang)}
</main>
${footer(lang)}
</body>
</html>
`;
}

/** 404.html: served by GitHub Pages for any unknown path, so its links are absolute. */
export function render404() {
  const lang = DEFAULT_LANG;
  const others = LANGS.filter((l) => l !== DEFAULT_LANG)
    .map((l) => `<li lang="${l}"><a href="/${l}/" hreflang="${l}">${escapeHtml(t(l, 'notFoundLink'))}</a></li>`)
    .join('');
  return `<!doctype html>
<html lang="${lang}" dir="ltr">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${escapeHtml(t(lang, 'notFoundTitle'))} · ${escapeHtml(t(lang, 'htmlTitle'))}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/style.css">
</head>
<body>
${header(lang, '/', false)}
<main class="wrap" id="main">
<div class="intro">
<h1>${escapeHtml(t(lang, 'notFoundTitle'))}</h1>
<p class="lead">${escapeHtml(t(lang, 'notFoundText'))}</p>
<p><a class="btn" href="/">${escapeHtml(t(lang, 'notFoundLink'))}</a></p>
<ul class="plain">${others}</ul>
</div>
</main>
${footer(lang)}
</body>
</html>
`;
}

export function renderSitemap(nowMs) {
  const lastmod = new Date(nowMs).toISOString().slice(0, 10);
  const alt = LANGS.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${SITE_ORIGIN}/${langPath(l)}"/>`).join('');
  const urls = LANGS.map((l) => `<url><loc>${SITE_ORIGIN}/${langPath(l)}</loc><lastmod>${lastmod}</lastmod>${alt}<xhtml:link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/"/></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`;
}

export function renderRobots() {
  return `User-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`;
}
