// Read: the draft laid out like a blog post. Raw HTML in the text is shown as text.
import { Marked } from 'marked';
import { titleOf, stats } from './text.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SAFE_URL = /^(https?:|mailto:|#|\/|\.)/i;

const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
let ids = new Map(), heads = [];
const uniqueId = text => { const base = slug(text), n = (ids.get(base) || 0) + 1; ids.set(base, n); return n > 1 ? `${base}-${n}` : base; };

// [[Name]] or [[Name|label]]: a link to another document (opened by the app).
const wikilink = {
  name: 'wikilink', level: 'inline',
  start: src => { const i = src.indexOf('[['); return i < 0 ? undefined : i; },
  tokenizer(src) {
    const m = /^\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/.exec(src);
    if (m) return { type: 'wikilink', raw: m[0], name: m[1].trim(), label: (m[2] || m[1]).trim() };
  },
  renderer: t => `<a class="wikilink" href="#" data-wiki="${esc(t.name)}">${esc(t.label)}</a>`,
};

// Footnotes: [^id] in the text, and a line "[^id]: note" anywhere. Numbered by first use, listed at the end.
let notes = new Map(), noteOrder = [];
const footnoteRef = {
  name: 'footnoteRef', level: 'inline',
  start: src => { const i = src.indexOf('[^'); return i < 0 ? undefined : i; },
  tokenizer(src) {
    const m = /^\[\^([^\]\s]+)\]/.exec(src);
    if (m && notes.has(m[1])) return { type: 'footnoteRef', raw: m[0], id: m[1] };
  },
  renderer: t => {
    let n = noteOrder.indexOf(t.id) + 1; if (!n) { noteOrder.push(t.id); n = noteOrder.length; }
    return `<sup class="fnref"><a href="#fn-${esc(slug(t.id))}" id="fnref-${esc(slug(t.id))}">${n}</a></sup>`;
  },
};
function takeNotes(text) {
  notes = new Map(); noteOrder = [];
  let fence = false;
  return text.split('\n').filter(line => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && /^\[\^([^\]\s]+)\]:\s?(.*)$/.exec(line);
    if (m) { notes.set(m[1], m[2]); return false; }
    return true;
  }).join('\n');
}

// Content blocks: a line that is just /Title puts that document's text there (as in iA Writer).
// Unknown titles stay as typed; a document never includes itself; at most 5 levels deep.
export const blockName = line => { const m = /^\/(\S.*?)\s*$/.exec(line); return m ? m[1].replace(/\.(md|markdown|txt)$/i, '') : null; };
export function expandBlocks(text, lookup, seen = new Set(), depth = 0) {
  if (!lookup || depth > 5) return text;
  let fence = false;
  return text.split('\n').map(line => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const name = !fence && blockName(line);
    if (!name || seen.has(name.toLowerCase())) return line;
    const inner = lookup(name);
    if (inner == null) return line;
    return expandBlocks(inner, lookup, new Set([...seen, name.toLowerCase()]), depth + 1);
  }).join('\n');
}

// Read shows smart punctuation (as iA's Preview does): curly quotes, — for --, … for ...; the text itself is untouched.
export const smarten = t => t
  .replace(/---?/g, m => (m.length === 3 ? '—' : '—')).replace(/\.\.\./g, '…')
  .replace(/(^|[\s(\[{\u2014–-])"/g, '$1“').replace(/"/g, '”')
  .replace(/(^|[\s(\[{\u2014–-])'/g, '$1‘').replace(/'/g, '’');

const md = new Marked({
  walkTokens(t) { if (t.type === 'text' && !t.tokens && typeof t.text === 'string') t.text = smarten(t.text); },
  extensions: [wikilink, footnoteRef],
  gfm: true,
  breaks: false,
  renderer: {
    html: ({ text }) => esc(text),
    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens);
      if (!SAFE_URL.test(href || '')) return inner;
      return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''} target="_blank" rel="noopener">${inner}</a>`;
    },
    heading({ tokens, depth }) {
      const inner = this.parser.parseInline(tokens), id = uniqueId(inner);
      heads.push({ depth, id, inner });
      return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
    },
    image({ href, text }) { return SAFE_URL.test(href || '') ? `<img src="${esc(href)}" alt="${esc(text)}">` : esc(text); },
  },
});

export function renderRead(doc, { lookup } = {}) {
  const text = String(doc.text || '');
  const lines = text.split('\n');
  const first = lines.findIndex(l => l.trim());
  const body = first >= 0 && /^\s*#\s/.test(lines[first]) ? lines.slice(first + 1).join('\n') : text;
  const date = new Date(doc.updated || Date.now()).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const { minutes } = stats(text);
  ids = new Map(); heads = [];
  let html = md.parse(takeNotes(expandBlocks(body, lookup, new Set([titleOf(text).toLowerCase()]))));
  if (noteOrder.length) html += `<section class="footnotes"><ol>${noteOrder.map(id => `<li id="fn-${esc(slug(id))}">${md.parseInline(notes.get(id))} <a href="#fnref-${esc(slug(id))}" class="back">↩</a></li>`).join('')}</ol></section>`;
  // {{TOC}} on a line of its own: the headings, linked.
  if (html.includes('<p>{{TOC}}</p>')) {
    const top = Math.min(...heads.map(h => h.depth));
    const toc = heads.length ? `<nav class="toc"><ul>${heads.map(h => `<li class="toc-${h.depth - top}"><a href="#${h.id}">${h.inner}</a></li>`).join('')}</ul></nav>` : '';
    html = html.split('<p>{{TOC}}</p>').join(toc);
  }
  return `<article class="read">
  <header><h1>${esc(titleOf(text))}</h1><p class="meta">${esc(date)} · ${Math.max(1, minutes)} min read</p></header>
  <div class="body">${html}</div>
</article>`;
}
