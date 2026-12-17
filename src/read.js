// Read: the draft laid out like a blog post. Raw HTML in the text is shown as text.
import { Marked } from 'marked';
import { titleOf, stats } from './text.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SAFE_URL = /^(https?:|mailto:|#|\/|\.)/i;

const slug = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
let ids = new Map(), heads = [];
const uniqueId = text => { const base = slug(text), n = (ids.get(base) || 0) + 1; ids.set(base, n); return n > 1 ? `${base}-${n}` : base; };

const md = new Marked({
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

export function renderRead(doc) {
  const text = String(doc.text || '');
  const lines = text.split('\n');
  const first = lines.findIndex(l => l.trim());
  const body = first >= 0 && /^\s*#\s/.test(lines[first]) ? lines.slice(first + 1).join('\n') : text;
  const date = new Date(doc.updated || Date.now()).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const { minutes } = stats(text);
  ids = new Map(); heads = [];
  let html = md.parse(body);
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
