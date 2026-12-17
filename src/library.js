// The library: one quiet list of documents. Keyboard first: type to filter,
// ↑ ↓ to move, Return to open, ⌘⌫ to trash, Esc to clear or go back.
import { titleOf, stats } from './text.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const L = { docs: [], query: '', selectedId: null, opts: {}, shown: [] };

function when(ts) {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

function visible() {
  const q = L.query.trim();
  const trash = /^trash:/i.test(q);
  const words = norm(q.replace(/^trash:/i, '')).split(/\s+/).filter(Boolean);
  return L.docs
    .filter(d => (trash ? d.deleted : !d.deleted))
    .filter(d => { const hay = norm(d.text.slice(0, 20000)); return words.every(w => hay.includes(w)); })
    .sort((a, b) => b.updated - a.updated);
}

function render() {
  L.shown = visible();
  if (!L.shown.some(d => d.id === L.selectedId)) L.selectedId = L.shown[0] ? L.shown[0].id : null;
  const list = $('#library .rows');
  list.innerHTML = L.shown.length ? L.shown.map(d => `
    <div class="row${d.id === L.selectedId ? ' sel' : ''}" data-id="${esc(d.id)}">
      <span class="title">${esc(titleOf(d.text))}</span>
      <span class="meta">${stats(d.text).words} w · ${esc(when(d.updated))}</span>
    </div>`).join('') : `<p class="empty">${L.query ? 'Nothing matches.' : 'No documents yet. ⌘N starts one.'}</p>`;
  const sel = list.querySelector('.sel'); if (sel) sel.scrollIntoView({ block: 'nearest' });
}

export function showLibrary(docs, { query = L.query, selectedId = L.selectedId, onOpen, onTrash } = {}) {
  L.docs = docs; L.query = query; L.selectedId = selectedId; L.opts = { onOpen, onTrash };
  const input = $('#library input');
  input.value = L.query;
  render();
  input.focus();
}
export function refreshLibrary(docs, selectId) { L.docs = docs; if (selectId) L.selectedId = selectId; render(); }
export const selectedDoc = () => L.selectedId;

function move(by) {
  const i = L.shown.findIndex(d => d.id === L.selectedId);
  const next = L.shown[Math.max(0, Math.min(L.shown.length - 1, i + by))];
  if (next) { L.selectedId = next.id; render(); }
}

export function wireLibrary({ onEscape }) {
  const input = $('#library input');
  input.addEventListener('input', () => { L.query = input.value; render(); });
  input.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (L.selectedId) L.opts.onOpen(L.selectedId); }
    else if (e.key === 'Escape') { e.preventDefault(); if (L.query) { L.query = input.value = ''; render(); } else onEscape(); }
    else if (mod && e.key === 'Backspace' && !input.value) { e.preventDefault(); if (L.selectedId) L.opts.onTrash(L.selectedId); }   // with a query, ⌘⌫ just clears it
  });
  $('#library .rows').addEventListener('click', e => {
    const row = e.target.closest('.row'); if (row) L.opts.onOpen(row.dataset.id);
  });
}
