// The library. Wide screens (≥1100px): two columns, folders | documents, as in iA Writer.
// Narrower: one column you drill into (folders, then documents). Phones: full screen.
// Keyboard: type to filter (every folder), ↑ ↓ move, Return opens, ← → switch columns,
// ⌘⌫ trashes a document or archives/unarchives a folder, Return on a folder renames it,
// Esc clears the filter, leaves a folder, then goes back to the text.
import { titleOf } from './text.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ARCHIVE = '\u0000archive';                    // the one-column view that lists archived folders
const TWO = window.matchMedia('(min-width: 1100px)');
const L = { docs: [], folders: [], query: '', folder: null, sel: null, fsel: 'all', col: 'files', showArchive: false, editing: null, opts: {}, shown: [], fshown: [] };

function when(ts) {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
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

const two = () => TWO.matches;
const archived = () => new Set(L.folders.filter(f => f.archived).map(f => f.name));
// Every folder: stored ones (they may be empty) plus any a document names.
function allFolders() {
  const map = new Map(L.folders.map(f => [f.name, { name: f.name, archived: !!f.archived, n: 0, updated: 0 }]));
  for (const d of L.docs) if (!d.deleted && d.folder) {
    const f = map.get(d.folder) || { name: d.folder, archived: false, n: 0, updated: 0 };
    f.n++; f.updated = Math.max(f.updated, d.updated); map.set(d.folder, f);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/* ---------- the folder column (two-column mode) ---------- */
function folderRowsNow() {
  const fs = allFolders(), active = fs.filter(f => !f.archived), old = fs.filter(f => f.archived);
  const out = [{ key: 'all', label: 'All documents', n: L.docs.filter(d => !d.deleted && !archived().has(d.folder)).length }];
  for (const f of active) out.push({ key: 'f:' + f.name, label: f.name, n: f.n, folder: f.name });
  out.push({ key: 'new', label: '+ New folder' });
  if (old.length) {
    out.push({ key: 'archive', label: (L.showArchive ? '▾ ' : '▸ ') + 'Archive', n: old.length });
    if (L.showArchive) for (const f of old) out.push({ key: 'f:' + f.name, label: f.name, n: f.n, folder: f.name, old: true });
  }
  return out;
}
function renderFolders() {
  const box = $('#library .folders');
  if (!two()) { box.innerHTML = ''; return; }
  L.fshown = folderRowsNow();
  if (!L.fshown.some(r => r.key === L.fsel)) L.fsel = 'all';
  const editRow = k => L.editing && L.editing.key === k;
  let html = '';
  if (editRow('new')) html += `<div class="frow editing"><input class="fedit" value="" placeholder="Folder name" spellcheck="false"></div>`;
  html += L.fshown.map(r => {
    if (editRow(r.key) && r.folder) return `<div class="frow editing"><input class="fedit" value="${esc(r.folder)}" spellcheck="false"></div>`;
    const cls = ['frow', r.key === L.fsel ? 'sel' : '', L.col === 'folders' && r.key === L.fsel ? 'focus' : '', r.old ? 'old' : '', r.key === 'new' ? 'add' : '', r.key === 'archive' ? 'arch' : ''].filter(Boolean).join(' ');
    return `<div class="${cls}" data-key="${esc(r.key)}"${r.folder != null ? ` data-folder="${esc(r.folder)}"` : ''}><span class="fname">${esc(r.label)}</span>${r.n != null && r.key !== 'archive' ? `<span class="meta">${r.n}</span>` : ''}</div>`;
  }).join('');
  box.innerHTML = '<div class="fhead">Folders</div>' + html;
  const input = box.querySelector('.fedit');
  if (input) { input.focus(); input.select(); }
}

/* ---------- the document list ---------- */
function rowsNow() {
  const q = L.query.trim(), byDate = (a, b) => b.updated - a.updated, arch = archived();
  if (q) {
    const trash = /^trash:/i.test(q);
    const words = norm(q.replace(/^trash:/i, '')).split(/\s+/).filter(Boolean);
    return L.docs.filter(d => (trash ? d.deleted : !d.deleted))
      .filter(d => { const hay = norm(d.text.slice(0, 20000) + ' ' + (d.folder || '')); return words.every(w => hay.includes(w)); })
      .sort(byDate).map(d => ({ key: 'd:' + d.id, kind: 'doc', doc: d, showFolder: true }));
  }
  const live = L.docs.filter(d => !d.deleted), out = [];
  let docs;
  if (two()) docs = L.folder == null ? live.filter(d => !arch.has(d.folder)) : live.filter(d => d.folder === L.folder);
  else if (L.folder === ARCHIVE) {
    for (const f of allFolders().filter(f => f.archived)) out.push({ key: 'f:' + f.name, kind: 'folder', folder: f });
    return out;
  } else if (L.folder == null) {
    for (const f of allFolders().filter(f => !f.archived).sort((a, b) => b.updated - a.updated)) out.push({ key: 'f:' + f.name, kind: 'folder', folder: f });
    docs = live.filter(d => !d.folder);
  } else docs = live.filter(d => d.folder === L.folder);
  for (const d of docs.sort(byDate)) {
    out.push({ key: 'd:' + d.id, kind: 'doc', doc: d, showFolder: two() && L.folder == null });
    if (d.id === L.opts.currentId) for (const h of outlineOf(d.text)) out.push({ key: `h:${d.id}:${h.pos}`, kind: 'heading', doc: d, head: h });
  }
  if (!two() && L.folder == null && allFolders().some(f => f.archived)) out.push({ key: 'archive', kind: 'archive', n: allFolders().filter(f => f.archived).length });
  return out;
}

function render() {
  renderFolders();
  L.shown = rowsNow();
  if (!L.shown.some(r => r.key === L.sel)) L.sel = L.shown[0] ? L.shown[0].key : null;
  const head = L.query.trim() ? '' : two() ? esc(L.folder == null ? 'All documents' : L.folder) : L.folder === ARCHIVE ? '<span class="up">‹</span> Archive' : L.folder ? `<span class="up">‹</span> ${esc(L.folder)}` : '';
  $('#library .crumb').innerHTML = head;
  const list = $('#library .rows');
  const focusFiles = L.col === 'files' || !two();
  list.innerHTML = L.shown.length ? L.shown.map(r => {
    const sel = r.key === L.sel ? (focusFiles ? ' sel' : ' sel dim') : '';
    if (r.kind === 'folder') return `<div class="row folder${sel}" data-key="${esc(r.key)}" data-folder="${esc(r.folder.name)}"><span class="fname">${esc(r.folder.name)}</span><span class="meta">${r.folder.n}</span></div>`;
    if (r.kind === 'archive') return `<div class="row folder arch${sel}" data-key="archive"><span class="fname">Archive</span><span class="meta">${r.n}</span></div>`;
    if (r.kind === 'heading') return `<div class="row heading h${r.head.depth}${sel}" data-key="${esc(r.key)}"><span class="htext">${esc(r.head.text)}</span></div>`;
    const d = r.doc, sn = snippet(d.text);
    if (L.editing && L.editing.key === r.key) return `<div class="row doc editing" data-key="${esc(r.key)}"><input class="dedit" value="${esc(titleOf(d.text))}" spellcheck="false"></div>`;
    return `<div class="row doc${sel}${d.id === L.opts.currentId ? ' current' : ''}" data-key="${esc(r.key)}" draggable="true">
      <div class="line"><span class="title">${esc(titleOf(d.text))}</span><span class="meta">${r.showFolder && d.folder ? esc(d.folder) + ' · ' : ''}${esc(when(d.updated))}</span></div>
      ${sn ? `<div class="snip">${esc(sn)}</div>` : ''}
    </div>`;
  }).join('') : `<p class="empty">${L.query ? 'Nothing matches.' : L.folder ? 'Empty folder. ⌘N writes in it.' : 'No documents yet. ⌘N starts one.'}</p>`;
  const de = list.querySelector('.dedit'); if (de) { de.focus(); de.select(); }
  const s = list.querySelector('.sel'); if (s) s.scrollIntoView({ block: 'nearest' });
  const f = $('#library .folders .frow.sel'); if (f) f.scrollIntoView({ block: 'nearest' });
}

export function showLibrary(docs, folders, { query = L.query, currentId = null, folder, onOpen, onTrash, onHeading, onFolder, onRename, onContext } = {}) {
  L.docs = docs; L.folders = folders; L.query = query; L.opts = { onOpen, onTrash, onHeading, onFolder, onRename, onContext, currentId };
  if (folder !== undefined) { L.folder = folder; L.fsel = folder == null ? 'all' : 'f:' + folder; if (folder && archived().has(folder)) L.showArchive = true; }
  L.col = 'files'; L.editing = null;
  L.sel = currentId ? 'd:' + currentId : L.sel;
  const input = $('#library input.find');
  input.value = L.query;
  render();
  input.focus();
}
export function refreshLibrary(docs, selectId, folders) { L.docs = docs; if (folders) L.folders = folders; if (selectId) L.sel = 'd:' + selectId; if (!L.editing) render(); }
export const selectedDoc = () => (L.col === 'files' && L.sel && L.sel.startsWith('d:') ? L.sel.slice(2) : null);
export const currentFolder = () => (L.folder === ARCHIVE ? null : L.folder);
// Right-click menu actions.
export function startRename(key) {
  if (key.startsWith('f:') && !two()) { const from = key.slice(2); promptFolder(from, name => { if (name && name !== from) L.opts.onFolder({ type: 'rename', from, name }); }); return; }
  if (key.startsWith('f:')) { L.col = 'folders'; L.fsel = key; }
  else { L.col = 'files'; L.sel = key; }
  L.editing = { key }; render();
}
export function showFolder(name) { if (two()) { setFolderView(name == null ? 'all' : 'f:' + name); L.col = 'files'; } else { L.folder = name; L.sel = null; } render(); }
export function startNewFolder() { if (two()) { L.col = 'folders'; } L.editing = { key: 'new' }; render(); if (!two()) promptFolder('', name => name && L.opts.onFolder({ type: 'create', name })); }

// One column has no folder list to type into: ask in a small prompt instead.
function promptFolder(value, done) {
  L.editing = null;
  const name = window.prompt('Folder name', value);
  done(name == null ? null : name.trim().slice(0, 60));
}

function setFolderView(key) {
  L.fsel = key;
  if (key === 'all') L.folder = null;
  else if (key.startsWith('f:')) L.folder = key.slice(2);
  L.sel = null;
}
function moveFiles(by) {
  const i = L.shown.findIndex(r => r.key === L.sel);
  const next = L.shown[Math.max(0, Math.min(L.shown.length - 1, i + by))];
  if (next) { L.sel = next.key; render(); }
}
function moveFolders(by) {
  const rows = L.fshown.filter(r => r.key !== 'new');
  const i = rows.findIndex(r => r.key === L.fsel);
  const next = rows[Math.max(0, Math.min(rows.length - 1, i + by))];
  if (!next) return;
  if (next.key === 'archive') L.fsel = 'archive'; else setFolderView(next.key);
  render();
}
function activate(key) {
  if (key === 'archive') { L.folder = ARCHIVE; L.sel = null; render(); return; }
  const r = L.shown.find(x => x.key === key); if (!r) return;
  if (r.kind === 'folder') { L.folder = r.folder.name; L.sel = null; render(); }
  else if (r.kind === 'heading') L.opts.onHeading(r.doc.id, r.head.pos);
  else L.opts.onOpen(r.doc.id);
}
function activateFolder(key) {
  if (key === 'new') { L.editing = { key: 'new' }; render(); }
  else if (key === 'archive') { L.showArchive = !L.showArchive; render(); }
  else if (key.startsWith('f:')) { L.editing = { key }; render(); }
}
function up() { const f = L.folder; L.folder = null; L.sel = f && f !== ARCHIVE ? 'f:' + f : 'archive'; render(); }
function finishEdit(commit) {
  const ed = L.editing; if (!ed) return;
  if (ed.key.startsWith('d:')) {
    const de = $('#library .dedit'), title = de ? de.value.trim() : '';
    L.editing = null;
    if (commit && title) L.opts.onRename(ed.key.slice(2), title);
    render(); $('#library input.find').focus(); return;
  }
  const input = $('#library .fedit'), name = input ? input.value.trim().slice(0, 60) : '';
  L.editing = null;
  if (commit && name) {
    if (ed.key === 'new') { L.opts.onFolder({ type: 'create', name }); setFolderView('f:' + name); }
    else if (ed.key.slice(2) !== name) { L.opts.onFolder({ type: 'rename', from: ed.key.slice(2), name }); setFolderView('f:' + name); }
  }
  render();
  $('#library input.find').focus();
}

export function wireLibrary({ onEscape }) {
  const input = $('#library input.find');
  input.addEventListener('input', () => { L.query = input.value; L.col = 'files'; render(); });
  input.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    const inFolders = two() && L.col === 'folders';
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); (inFolders ? moveFolders : moveFiles)(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'ArrowLeft' && two() && !input.value && !mod) { e.preventDefault(); L.col = 'folders'; render(); }
    else if (e.key === 'ArrowRight' && two() && !input.value && !mod) { e.preventDefault(); if (L.fsel === 'archive') { L.showArchive = true; } L.col = 'files'; render(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (inFolders) activateFolder(L.fsel); else if (L.sel) activate(L.sel); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      if (L.query) { L.query = input.value = ''; render(); }
      else if (inFolders) { L.col = 'files'; render(); }
      else if (!two() && L.folder) up();
      else onEscape();
    }
    else if (mod && e.key === 'Backspace' && !input.value) {           // with a query, ⌘⌫ just clears it
      e.preventDefault();
      if (inFolders) { if (L.fsel.startsWith('f:')) L.opts.onFolder({ type: 'archive', name: L.fsel.slice(2) }); }
      else if (L.sel && L.sel.startsWith('f:')) L.opts.onFolder({ type: 'archive', name: L.sel.slice(2) });
      else { const id = selectedDoc(); if (id) L.opts.onTrash(id); }
    }
  });
  const rows = $('#library .rows'), folders = $('#library .folders');
  rows.addEventListener('click', e => { const row = e.target.closest('.row'); if (row) { L.col = 'files'; L.sel = row.dataset.key; activate(row.dataset.key); } });
  folders.addEventListener('click', e => {
    const row = e.target.closest('.frow'); if (!row || row.classList.contains('editing')) return;
    const k = row.dataset.key;
    if (k === 'new' || k === 'archive') activateFolder(k); else { setFolderView(k); L.col = 'files'; render(); input.focus(); }
  });
  folders.addEventListener('dblclick', e => { const row = e.target.closest('.frow'); if (row && row.dataset.key.startsWith('f:')) activateFolder(row.dataset.key); });
  folders.addEventListener('keydown', e => {
    if (!e.target.classList.contains('fedit')) return;
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
  });
  folders.addEventListener('focusout', e => { if (e.target.classList.contains('fedit')) setTimeout(() => L.editing && finishEdit(true), 0); });
  // Drag a document: onto a folder to move it there, or into the text to embed it as a content block.
  rows.addEventListener('keydown', e => {
    if (!e.target.classList.contains('dedit')) return;
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
  });
  rows.addEventListener('focusout', e => { if (e.target.classList.contains('dedit')) setTimeout(() => L.editing && finishEdit(true), 0); });
  // Right-click: the row under the pointer becomes the selection, then the app shows its menu.
  const ctx = (e, what) => { e.preventDefault(); L.opts.onContext && L.opts.onContext(what, e.clientX, e.clientY); };
  rows.addEventListener('contextmenu', e => {
    if (e.target.closest('.dedit')) return;
    const row = e.target.closest('.row');
    if (!row) return;
    L.col = 'files'; L.sel = row.dataset.key; render();
    const k = row.dataset.key;
    if (k.startsWith('d:')) ctx(e, { type: 'doc', id: k.slice(2) });
    else if (k.startsWith('f:')) ctx(e, { type: 'folder', name: k.slice(2), archived: archived().has(k.slice(2)) });
    else if (k.startsWith('h:')) ctx(e, { type: 'doc', id: k.split(':')[1] });
    else ctx(e, { type: 'blank' });
  });
  folders.addEventListener('contextmenu', e => {
    if (e.target.closest('.fedit')) return;
    const row = e.target.closest('.frow');
    const k = row && row.dataset.key;
    if (k && k.startsWith('f:')) { L.col = 'folders'; setFolderView(k); render(); ctx(e, { type: 'folder', name: k.slice(2), archived: archived().has(k.slice(2)) }); }
    else ctx(e, { type: 'blank' });
  });
  $('#library').addEventListener('contextmenu', e => { if (!e.defaultPrevented && !e.target.closest('input')) ctx(e, { type: 'blank' }); });   // empty space
  rows.addEventListener('dragstart', e => {
    const row = e.target.closest('.row.doc'), r = row && L.shown.find(x => x.key === row.dataset.key);
    if (!r) return;
    e.dataTransfer.setData('text/plain', '/' + titleOf(r.doc.text) + '\n');
    e.dataTransfer.setData('application/x-writer-doc', r.doc.id);
  });
  for (const box of [folders, rows]) {
    box.addEventListener('dragover', e => { const t = e.target.closest('[data-folder], .frow[data-key="all"]'); if (t && e.dataTransfer.types.includes('application/x-writer-doc')) { e.preventDefault(); t.classList.add('drop'); } });
    box.addEventListener('dragleave', e => { const t = e.target.closest('.drop'); if (t) t.classList.remove('drop'); });
    box.addEventListener('drop', e => {
      const t = e.target.closest('[data-folder], .frow[data-key="all"]'), id = e.dataTransfer.getData('application/x-writer-doc');
      if (!t || !id) return;
      e.preventDefault(); t.classList.remove('drop');
      L.opts.onFolder({ type: 'move', id, name: t.dataset.folder || null });
    });
  }
  $('#library .crumb').addEventListener('click', () => { if (!two() && L.folder) { up(); input.focus(); } });
  TWO.addEventListener('change', () => { if (document.body.classList.contains('moment-library') || document.body.classList.contains('side')) render(); });
}
