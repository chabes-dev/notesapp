// The library: folders, then documents, and the open document's outline. Keyboard first:
// type to filter (across every folder), ↑ ↓ to move, Return to open, ⌘⌫ to trash,
// Esc to clear the filter, then leave the folder, then go back.
// On wide screens it is a sidebar beside the text; on phones it fills the screen.
import { titleOf } from './text.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const L = { docs: [], query: '', folder: null, sel: null, opts: {}, shown: [] };

function when(ts) {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
// The first lines after the title, without Markdown marks.
function snippet(text) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  return lines.slice(1).join(' ').replace(/^#+\s*|[*_~`>#]+|\[([^\]]*)\]\([^)]*\)/g, (m, a) => a || ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
}
// Headings of a document after its title line: [{ text, depth, pos }].
export function outlineOf(text) {
  const out = []; let pos = 0, first = true;
  for (const line of String(text || '').split('\n')) {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (line.trim() && first) first = false;
    else if (m) out.push({ text: m[2], depth: m[1].length, pos });
    pos += line.length + 1;
  }
  return out;
}

function rowsNow() {
  const q = L.query.trim(), live = L.docs.filter(d => !d.deleted), byDate = (a, b) => b.updated - a.updated;
  if (/^trash:/i.test(q) || q) {
    const trash = /^trash:/i.test(q);
    const words = norm(q.replace(/^trash:/i, '')).split(/\s+/).filter(Boolean);
    return L.docs.filter(d => (trash ? d.deleted : !d.deleted))
      .filter(d => { const hay = norm(d.text.slice(0, 20000) + ' ' + (d.folder || '')); return words.every(w => hay.includes(w)); })
      .sort(byDate).map(d => ({ key: 'd:' + d.id, kind: 'doc', doc: d, inFolder: true }));
  }
  const out = [];
  if (!L.folder) {
    const folders = new Map();
    for (const d of live) if (d.folder) { const f = folders.get(d.folder) || { name: d.folder, n: 0, updated: 0 }; f.n++; f.updated = Math.max(f.updated, d.updated); folders.set(d.folder, f); }
    for (const f of [...folders.values()].sort((a, b) => b.updated - a.updated)) out.push({ key: 'f:' + f.name, kind: 'folder', folder: f });
  }
  for (const d of live.filter(d => (d.folder || null) === L.folder).sort(byDate)) {
    out.push({ key: 'd:' + d.id, kind: 'doc', doc: d });
    if (d.id === L.opts.currentId) for (const h of outlineOf(d.text)) out.push({ key: `h:${d.id}:${h.pos}`, kind: 'heading', doc: d, head: h });
  }
  return out;
}

function render() {
  L.shown = rowsNow();
  if (!L.shown.some(r => r.key === L.sel)) L.sel = L.shown[0] ? L.shown[0].key : null;
  $('#library .crumb').innerHTML = L.folder && !L.query.trim() ? `<span class="up">‹</span> ${esc(L.folder)}` : '';
  const list = $('#library .rows');
  list.innerHTML = L.shown.length ? L.shown.map(r => {
    const sel = r.key === L.sel ? ' sel' : '';
    if (r.kind === 'folder') return `<div class="row folder${sel}" data-key="${esc(r.key)}"><span class="fname">${esc(r.folder.name)}</span><span class="meta">${r.folder.n}</span></div>`;
    if (r.kind === 'heading') return `<div class="row heading h${r.head.depth}${sel}" data-key="${esc(r.key)}"><span class="htext">${esc(r.head.text)}</span></div>`;
    const d = r.doc, sn = snippet(d.text);
    return `<div class="row doc${sel}${d.id === L.opts.currentId ? ' current' : ''}" data-key="${esc(r.key)}" draggable="true">
      <div class="line"><span class="title">${esc(titleOf(d.text))}</span><span class="meta">${r.inFolder && d.folder ? esc(d.folder) + ' · ' : ''}${esc(when(d.updated))}</span></div>
      ${sn ? `<div class="snip">${esc(sn)}</div>` : ''}
    </div>`;
  }).join('') : `<p class="empty">${L.query ? 'Nothing matches.' : 'No documents yet. ⌘N starts one.'}</p>`;
  const s = list.querySelector('.sel'); if (s) s.scrollIntoView({ block: 'nearest' });
}

export function showLibrary(docs, { query = L.query, currentId = null, folder, onOpen, onTrash, onHeading } = {}) {
  L.docs = docs; L.query = query; L.opts = { onOpen, onTrash, onHeading, currentId };
  if (folder !== undefined) L.folder = folder;
  L.sel = currentId ? 'd:' + currentId : L.sel;
  const input = $('#library input');
  input.value = L.query;
  render();
  input.focus();
}
export function refreshLibrary(docs, selectId) { L.docs = docs; if (selectId) L.sel = 'd:' + selectId; render(); }
export const selectedDoc = () => (L.sel && L.sel.startsWith('d:') ? L.sel.slice(2) : null);
export const currentFolder = () => L.folder;

function move(by) {
  const i = L.shown.findIndex(r => r.key === L.sel);
  const next = L.shown[Math.max(0, Math.min(L.shown.length - 1, i + by))];
  if (next) { L.sel = next.key; render(); }
}
function activate(key) {
  const r = L.shown.find(x => x.key === key); if (!r) return;
  if (r.kind === 'folder') { L.folder = r.folder.name; L.sel = null; render(); }
  else if (r.kind === 'heading') L.opts.onHeading(r.doc.id, r.head.pos);
  else L.opts.onOpen(r.doc.id);
}
function up() { const f = L.folder; L.folder = null; L.sel = 'f:' + f; render(); }

export function wireLibrary({ onEscape }) {
  const input = $('#library input');
  input.addEventListener('input', () => { L.query = input.value; render(); });
  input.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (L.sel) activate(L.sel); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      if (L.query) { L.query = input.value = ''; render(); }
      else if (L.folder) up();
      else onEscape();
    }
    else if (mod && e.key === 'Backspace' && !input.value) { e.preventDefault(); const id = selectedDoc(); if (id) L.opts.onTrash(id); }   // with a query, ⌘⌫ just clears it
  });
  $('#library .rows').addEventListener('click', e => { const row = e.target.closest('.row'); if (row) activate(row.dataset.key); });
  // Drag a document into the text to embed it as a content block.
  $('#library .rows').addEventListener('dragstart', e => {
    const row = e.target.closest('.row.doc'), r = row && L.shown.find(x => x.key === row.dataset.key);
    if (r) e.dataTransfer.setData('text/plain', '/' + titleOf(r.doc.text) + '\n');
  });
  $('#library .crumb').addEventListener('click', () => { if (L.folder) { up(); input.focus(); } });
}
