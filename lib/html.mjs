// HTML escaping and the tiny Markdown subset incident text may use: paragraphs, line breaks, **bold** and
// [text](https://link). Everything is escaped first, so no HTML in an incident file ever reaches the page.

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Inline formatting on already-escaped text: **bold** and [text](https://url) with an https URL only. */
function inline(escaped) {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^\s)"<>]+)\)/g, (_, text, url) => `<a href="${url}">${text}</a>`);
}

/** Markdown-lite to HTML: blank lines split paragraphs, single newlines become <br>. */
export function renderText(text) {
  const paragraphs = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs.map((p) => `<p>${inline(escapeHtml(p)).replace(/\n/g, '<br>')}</p>`).join('');
}
