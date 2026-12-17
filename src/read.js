// Read: the draft laid out like a blog post. Raw HTML in the text is shown as text.
import { Marked } from 'marked';
import { titleOf, stats } from './text.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SAFE_URL = /^(https?:|mailto:|#|\/|\.)/i;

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
  return `<article class="read">
  <header><h1>${esc(titleOf(text))}</h1><p class="meta">${esc(date)} · ${Math.max(1, minutes)} min read</p></header>
  <div class="body">${md.parse(body)}</div>
</article>`;
}
