import './styles.css';
import '@fontsource/source-serif-4/latin-400.css';
import '@fontsource/source-serif-4/latin-400-italic.css';
import '@fontsource/source-serif-4/latin-600.css';
import { store, migrateOldNotes } from './db.js';
import { createEditor } from './editor.js';
import { stats, titleOf } from './text.js';
import { detectLang } from './analyze.js';
import { renderRead } from './read.js';
import { zipSync, strToU8 } from 'fflate';
import { showLibrary, refreshLibrary, wireLibrary, selectedDoc, currentFolder, startNewFolder, startRename, showFolder } from './library.js';
import { showMenu, closeMenu, menuOpen, menuAt } from './menu.js';

const $ = s => document.querySelector(s);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const S = { folders: [], docs: new Map(), doc: null, editor: null, saveTimer: 0, statTimer: 0, previewTimer: 0 };
const bc = 'BroadcastChannel' in window ? new BroadcastChannel('writer') : null;   // keeps several windows in step
const announce = d => { try { bc && bc.postMessage({ t: 'doc', doc: d }); } catch {} };
let lastKey = 0;

function setTitle() { document.title = S.doc && S.editor && !document.body.classList.contains('moment-library') ? titleOf(S.editor.getText()) : 'Writer'; }
function setMoment(m) {
  document.body.className = document.body.className.replace(/\bmoment-\w+/g, '').trim() + ' moment-' + m;
  setTitle();
  if (m === 'library' || m === 'read') queueMicrotask(() => setTyping(false));
  queueMicrotask(() => { if (bar.classList.contains('show')) renderBar(); });
}

/* ---------- saving ---------- */
async function saveNow() {
  clearTimeout(S.saveTimer);
  const d = S.doc; if (!d || !S.editor) return;
  const text = S.editor.getText();
  if (text === d.text) return;
  // Another window saved this document since we loaded it, and we never heard: keep both versions.
  const stored = await store.get(d.id);
  if (stored && stored.updated > d.updated && stored.text !== d.text && S.doc === d) {
    const copy = { ...newDoc(), text, folder: d.folder, lang: detectLang(text.slice(0, 4000)) };
    S.docs.set(d.id, stored);
    S.doc = copy;
    try { localStorage.setItem('lastDoc', copy.id); } catch {}
    await store.put(copy); announce(copy);
    toast('This document changed in another window. Both versions are kept.');
    return;
  }
  d.text = text; d.updated = Date.now(); d.lang = detectLang(text.slice(0, 4000));
  await store.put(d); announce(d);
}

// Another window saved: take its version unless this window has unsaved typing (saveNow sorts that out).
function adopt(doc) {
  const mine = S.docs.get(doc.id);
  if (mine && mine.updated >= doc.updated && mine.deleted === doc.deleted) return;
  S.docs.set(doc.id, doc);
  if (S.doc && S.doc.id === doc.id && S.editor && S.editor.getText() === S.doc.text) {
    S.doc = doc;
    if (doc.deleted) { closeDoc().then(showLib); return; }
    S.editor.replaceText(doc.text);
  }
  if (document.body.classList.contains('moment-library')) refreshLibrary(allDocs());
}
if (bc) bc.onmessage = e => {
  if (e.data && e.data.t === 'doc' && e.data.doc) adopt(e.data.doc);
  else if (e.data && e.data.t === 'folders') loadFolders().then(() => refreshLibrary(allDocs(), null, S.folders));
};
async function resync() {                     // after sleep, or a message this window missed
  for (const d of await store.all()) adopt(d);
  await loadFolders();
}

/* ---------- folders: stored so they can be empty or archived; documents name theirs ---------- */
async function loadFolders() { try { S.folders = (await store.meta('folderList')) || []; } catch { S.folders = []; } }
async function saveFolders() { await store.setMeta('folderList', S.folders); if (bc) bc.postMessage({ t: 'folders' }); }
const folderEntry = name => { let f = S.folders.find(x => x.name === name); if (!f) { f = { name, archived: false, created: Date.now() }; S.folders.push(f); } return f; };
async function onFolder(op) {
  if (op.type === 'create') {
    const taken = S.folders.some(f => f.name.toLowerCase() === op.name.toLowerCase()) || allDocs().some(d => !d.deleted && d.folder && d.folder.toLowerCase() === op.name.toLowerCase());
    if (!taken) { folderEntry(op.name); await saveFolders(); toast(`Folder “${op.name}” · ⌘N writes in it`); }
  } else if (op.type === 'rename') {
    const f = folderEntry(op.from); f.name = op.name;
    for (const d of allDocs()) if (d.folder === op.from) { d.folder = op.name; d.updated = Date.now(); if (!isBlank(d)) { await store.put(d); announce(d); } }
    await saveFolders();
  } else if (op.type === 'archive') {
    const f = folderEntry(op.name); f.archived = !f.archived;
    await saveFolders();
    toast(f.archived ? `“${op.name}” archived · ⌘⌫ again brings it back` : `“${op.name}” is back`);
  } else if (op.type === 'move') { await moveDoc(op.id, op.name); return; }
  refreshLibrary(allDocs(), null, S.folders);
}
async function moveDoc(id, name) {
  const d = S.docs.get(id); if (!d) return;
  d.folder = name || null; d.updated = Date.now();
  if (name) { const f = folderEntry(name); if (f.archived) f.archived = false; await saveFolders(); }
  if (!isBlank(d)) { await store.put(d); announce(d); }
  refreshLibrary(allDocs(), null, S.folders);
  toast(name ? `Moved to “${name}”` : 'Moved out of its folder');
}
async function newFolder() { await showLib(); startNewFolder(); }
function scheduleSave() { clearTimeout(S.saveTimer); S.saveTimer = setTimeout(saveNow, 400); }

// Edit's footer: the parts-of-speech filter (⌘1–⌘5, or tap) and the counts.
const POS = [['noun', 'Nouns', 'Noun'], ['verb', 'Verbs', 'Verb'], ['adj', 'Adjectives', 'Adj'], ['adv', 'Adverbs', 'Adv'], ['conj', 'Conjunctions', 'Conj']];
function setFilter(pos) {
  if (pos && document.body.dataset.pos !== pos) document.body.dataset.pos = pos;
  else delete document.body.dataset.pos;
  for (const p of document.querySelectorAll('#status .pill')) p.classList.toggle('on', (p.dataset.pos || '') === (document.body.dataset.pos || ''));
}
function renderStatus() {
  const pills = [['', 'All', 'All'], ...POS].map(([k, label, short]) => `<button class="pill${(document.body.dataset.pos || '') === k ? ' on' : ''}" data-pos="${k}" tabindex="-1"><span class="full">${label}</span><span class="short">${short}</span></button>`).join('');
  $('#status').innerHTML = `<div class="pills">${pills}</div><div class="count"></div>`;
}
/* ---------- view settings (the ≡ menu and the counter), remembered on this device ---------- */
const SYN = [['adj', 'Adjectives'], ['noun', 'Nouns'], ['adv', 'Adverbs'], ['verb', 'Verbs'], ['conj', 'Conjunctions']];
const STY = [['filler', 'Fillers'], ['cliche', 'Clichés'], ['redundancy', 'Redundancies']];
const V = (() => { let v = {}; try { v = JSON.parse(localStorage.getItem('view') || '{}'); } catch {} return { syn: [], sty: [], stat: 'words', lastFocus: 'sentence', ...v }; })();
const saveView = () => { try { localStorage.setItem('view', JSON.stringify(V)); } catch {} };
const editorOpts = () => ({ analyze: V.syn.length + V.sty.length > 0 });
function applyView() {
  const b = document.body.classList;
  for (const [k] of SYN) b.toggle('syn-' + k, V.syn.includes(k));
  for (const [k] of STY) b.toggle('sty-' + k, V.sty.includes(k));
  b.toggle('syn-any', V.syn.length > 0); b.toggle('sty-any', V.sty.length > 0);
  if (S.editor) S.editor.setOpts(editorOpts());
  saveView(); updateCounter();
}
const flip = (list, k) => list.includes(k) ? list.filter(x => x !== k) : [...list, k];

// The counter at the bottom right shows one figure; its menu shows them all.
const STATS = [
  ['chars', st => [st.chars, 'character', 'characters']], ['nospace', st => [st.charsNoSpace, 'without spaces', 'without spaces']],
  ['words', st => [st.words, 'word', 'words']], ['sentences', st => [st.sentences, 'sentence', 'sentences']],
  ['time', st => [`${String(Math.floor(st.seconds / 3600)).padStart(2, '0')}:${String(Math.floor(st.seconds / 60) % 60).padStart(2, '0')}:${String(st.seconds % 60).padStart(2, '0')}`, 'reading time', 'reading time']],
  ['tasks', st => [`${st.tasks.done} of ${st.tasks.total}`, 'tasks', 'tasks']],
];
const statLabel = (k, st) => { const [x, one, many] = STATS.find(s => s[0] === k)[1](st); return `${typeof x === 'number' ? x.toLocaleString() : x} ${x === 1 ? one : many}`; };
function updateCounter() {
  clearTimeout(S.countTimer);
  S.countTimer = setTimeout(() => { const el = $('#fbar .fb-count'); if (el && S.editor) el.textContent = statLabel(V.stat, stats(S.editor.getText())); if (bar.classList.contains('show')) renderBar(); }, 120);
}
function statsMenu(x, y) {
  const st = stats(S.editor.getText());
  showMenu(x, y, STATS.map(([k]) => ({ label: statLabel(k, st), on: V.stat === k, run: () => { V.stat = k; saveView(); updateCounter(); S.editor.focus(); } })), { onClose: () => S.editor && S.editor.focus() });
}

// Bottom bar: the line's kind is marked; Heading and List open their choices.
function markBlock(kind) {
  const bar = $('#fbar'); if (!bar) return;
  const h = /^h(\d)$/.exec(kind), lists = { list: 'List', olist: 'Numbered', task: 'Task' };
  bar.querySelector('[data-f="body"]').classList.toggle('on', kind === 'body');
  const hb = bar.querySelector('[data-f="heading"]'); hb.textContent = 'Heading ' + (h ? h[1] : 1); hb.classList.toggle('on', !!h);
  const lb = bar.querySelector('[data-f="list"]'); lb.textContent = lists[kind] || 'List'; lb.classList.toggle('on', !!lists[kind]);
  bar.querySelector('[data-f="quote"]').classList.toggle('on', kind === 'quote');
}
function barPop(which, btn) {
  const r = btn.getBoundingClientRect(), x = r.left, y = r.top - 4;
  if (which === 'stats') return statsMenu(r.right - 236, y);
  const kind = S.editor.blockKind, f = k => () => S.editor.format(k);
  const items = which === 'heading'
    ? [1, 2, 3, 4, 5, 6].map(n => ({ label: 'Heading ' + n, key: '#'.repeat(n), on: kind === 'h' + n, run: f('h' + n) }))
    : [{ label: 'List', key: '-', on: kind === 'list', run: f('list') }, { label: 'Numbered list', key: '1.', on: kind === 'olist', run: f('olist') }, { label: 'Task list', key: '- [ ]', on: kind === 'task', run: f('task') }];
  showMenu(x, y, items, { onClose: () => S.editor.focus() });
}

function updateStatus() {
  clearTimeout(S.statTimer);
  S.statTimer = setTimeout(() => {
    if (!S.editor) return;
    if (!$('#status .count')) renderStatus();
    const st = stats(S.editor.getText()), n = (x, one, many) => `${x.toLocaleString()} ${x === 1 ? one : many}`;
    const time = `${Math.floor(st.seconds / 60)}:${String(st.seconds % 60).padStart(2, '0')}`;
    $('#status .count').innerHTML = [
      `<span class="wide">${n(st.chars, 'character', 'characters')}</span>`, `<span class="wide">${st.charsNoSpace.toLocaleString()} without spaces</span>`,
      `<span>${n(st.words, 'word', 'words')}</span>`, `<span>${n(st.sentences, 'sentence', 'sentences')}</span>`, `<span>${time} reading</span>`,
      st.tasks.total ? `<span>${st.tasks.done} of ${st.tasks.total} tasks</span>` : '',
    ].filter(Boolean).join('<i> · </i>');
  }, 150);
}

/* ---------- documents ---------- */
function newDoc(folder = null) {
  const now = Date.now();
  const d = { id: uid(), text: '', created: now, updated: now, lang: null, folder, deleted: 0 };
  S.docs.set(d.id, d);
  return d;
}
const allDocs = () => [...S.docs.values()];
const isBlank = d => !d.text.trim();

let toastTimer = 0, undo = null;
function toast(msg, undoFn) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('on');
  undo = undoFn || null;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('on'); undo = null; }, 6000);
}

// Close the open document (saving it; a blank one is discarded) and show the library.
async function closeDoc() {
  if (S.editor) {
    await saveNow();
    const d = S.doc;
    keepCursor();
    S.editor.destroy(); S.editor = null; S.doc = null;
    if (d && isBlank(d)) { S.docs.delete(d.id); await store.del(d.id); }
  }
  try { localStorage.removeItem('lastDoc'); } catch {}
}
async function showLib() {
  if (S.editor) await saveNow();
  setMoment('library');
  document.body.classList.add('side');
  showLibrary(allDocs(), S.folders, { currentId: S.doc ? S.doc.id : null, folder: S.doc ? S.doc.folder || null : undefined, onOpen: openById, onTrash: trashDoc, onHeading: openHeading, onFolder, onRename: renameDoc, onContext: libraryMenu });
}
/* ---------- links: [[wikilinks]], /content blocks, ⌘[ ⌘] ---------- */
const live = () => allDocs().filter(d => !d.deleted && !isBlank(d));
// Titles other documents can be linked by, newest first.
function linkTitles() {
  const seen = new Set(), out = [];
  for (const d of live().sort((a, b) => b.updated - a.updated)) {
    if (S.doc && d.id === S.doc.id) continue;
    const t = titleOf(d.text); if (!seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
  }
  return out;
}
// The document a title points at: same folder first, then the newest.
function findByTitle(name) {
  const key = String(name).trim().toLowerCase(), here = S.doc ? S.doc.folder || null : null;
  const hits = live().filter(d => titleOf(d.text).toLowerCase() === key).sort((a, b) => ((b.folder || null) === here) - ((a.folder || null) === here) || b.updated - a.updated);
  return hits[0] || null;
}
const lookupText = name => { const d = findByTitle(name); return d ? (S.doc && d.id === S.doc.id && S.editor ? S.editor.getText() : d.text) : null; };
const nav = { back: [], fwd: [] };
const here = () => (S.doc && S.editor ? { id: S.doc.id, pos: S.editor.selection.head } : null);
async function goTo(entry) {
  const d = (await store.get(entry.id)) || S.docs.get(entry.id);
  if (!d || d.deleted) return false;
  S.docs.set(d.id, d);
  await openDoc(d);
  if (entry.pos != null) S.editor.jump(entry.pos);
  return true;
}
// ⌘↩ on a link (or ⌘-click, or a click in Read/Preview): open it; a missing title becomes a new document beside this one.
async function openLink(name) {
  name = String(name).trim().slice(0, 80); if (!name) return;
  let d = findByTitle(name), fresh = false;
  if (!d) {
    d = newDoc(S.doc ? S.doc.folder || null : null);
    d.text = `# ${name}\n\n`;
    await store.put(d); announce(d); fresh = true;
  }
  if (S.doc && d.id === S.doc.id) { if (document.body.classList.contains('moment-read')) leaveRead(); return; }
  const from = here(); if (from) { nav.back.push(from); nav.fwd = []; }
  await openDoc(d);
  if (fresh) S.editor.jump(d.text.length);
}
async function history(dir) {
  const [from, to] = dir < 0 ? [nav.back, nav.fwd] : [nav.fwd, nav.back];
  while (from.length) {
    const entry = from.pop(), cur = here();
    if (await goTo(entry)) { if (cur) to.push(cur); return; }
  }
}

// ⌘0 again: back to the text, if there is one.
// On wide screens the sidebar can stay open while you write; ⌘0 closes it.
// ⌘0: into the Library (sidebar on wide screens); ⌘0 again: close it and back to the text.
function toggleLib() {
  const b = document.body.classList;
  if (b.contains('moment-library')) { if (S.doc && S.editor) { b.remove('side'); setMoment(S.editor.mode); S.editor.focus(); } }
  else showLib();
}
// The top bar's sidebar button just opens or closes it.
function toggleSide() {
  const b = document.body.classList;
  if (b.contains('side') || b.contains('moment-library')) { if (S.doc && S.editor) { b.remove('side'); if (b.contains('moment-library')) setMoment(S.editor.mode); S.editor.focus(); } }
  else showLib();
}
async function openHeading(id, pos) {
  if (!(S.doc && S.doc.id === id && S.editor)) await openById(id);
  else { setMoment(S.editor.mode); }
  S.editor.jump(pos);
}

// ⇧⌘M: move a document to a folder. Type a name (new or existing); empty takes it out of its folder.
let moveTarget = null, moveSel = 0;
function folderNames() {
  const f = new Map();
  for (const x of S.folders) if (!x.archived) f.set(x.name, x.created || 0);
  for (const d of allDocs()) if (!d.deleted && d.folder && !S.folders.some(x => x.name === d.folder && x.archived)) f.set(d.folder, Math.max(f.get(d.folder) || 0, d.updated));
  return [...f.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
}
function moveOptions() {
  const q = $('#move input').value.trim(), nq = q.toLowerCase(), d = S.docs.get(moveTarget);
  const opts = folderNames().filter(n => n.toLowerCase().includes(nq) && n !== (d && d.folder)).map(n => ({ name: n, label: n }));
  if (q && !opts.some(o => o.name.toLowerCase() === nq)) opts.push({ name: q.slice(0, 60), label: `New folder “${q.slice(0, 60)}”` });
  if (!q && d && d.folder) opts.unshift({ name: null, label: 'No folder' });
  return opts;
}
function renderMove() {
  const opts = moveOptions(); moveSel = Math.max(0, Math.min(moveSel, opts.length - 1));
  $('#move .opts').innerHTML = opts.map((o, i) => `<div class="opt${i === moveSel ? ' sel' : ''}" data-i="${i}">${o.label.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</div>`).join('');
}
function openMove(id) {
  const inLib = document.body.classList.contains('moment-library');
  moveTarget = typeof id === 'string' ? id : inLib ? selectedDoc() : S.doc && S.doc.id;
  if (!moveTarget || document.body.classList.contains('moment-read')) return;
  const box = $('#move'); box.hidden = false; moveSel = 0;
  const input = $('#move input'); input.value = ''; renderMove(); input.focus();
}
function closeMove() {
  $('#move').hidden = true; moveTarget = null;
  if (document.body.classList.contains('moment-library')) $('#library input.find').focus(); else if (S.editor) S.editor.focus();
}
async function applyMove(name) {
  const id = moveTarget; closeMove();
  await moveDoc(id, name);
}
$('#move input').addEventListener('input', () => { moveSel = 0; renderMove(); });
$('#move input').addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Escape') { e.preventDefault(); closeMove(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveSel += e.key === 'ArrowDown' ? 1 : -1; renderMove(); }
  else if (e.key === 'Enter') { e.preventDefault(); const o = moveOptions()[moveSel]; applyMove(o ? o.name : null); }
});
$('#move .opts').addEventListener('pointerdown', e => { const o = e.target.closest('.opt'); if (o) { e.preventDefault(); applyMove(moveOptions()[+o.dataset.i].name); } });
$('#move').addEventListener('pointerdown', e => { if (e.target.id === 'move') closeMove(); });
async function openById(id) {
  const d = (await store.get(id)) || S.docs.get(id); if (!d) return;
  S.docs.set(d.id, d);
  if (d.deleted) { d.deleted = 0; d.updated = Date.now(); await store.put(d); announce(d); }
  await openDoc(d);
}
async function trashDoc(id) {
  if (S.doc && S.doc.id === id) await closeDoc();
  const d = (await store.get(id)) || S.docs.get(id); if (!d) return;
  S.docs.set(d.id, d);
  d.deleted = Date.now(); d.updated = Date.now();
  refreshLibrary(allDocs());
  await store.put(d); announce(d);
  toast(`“${titleOf(d.text)}” moved to trash · ⌘Z Undo`, async () => { d.deleted = 0; d.updated = Date.now(); refreshLibrary(allDocs(), d.id); toast('Restored'); await store.put(d); announce(d); });
}
// Read: ⌘R opens the blog layout of the open document; ⌘R or Esc goes back to where you were.
async function toggleRead() {
  if (!S.doc || !S.editor) return;
  if (document.body.classList.contains('moment-read')) return leaveRead();
  await saveNow();
  const r = $('#read');
  r.innerHTML = renderRead(S.doc, { lookup: lookupText });
  r.scrollTop = 0;
  setMoment('read');
  r.focus();
}
function leaveRead() { setMoment(S.editor.mode); S.editor.focus(); }

// ⇧⌘P: Read's layout live beside the text, on wide screens. Remembered on this device.
const WIDE = window.matchMedia('(min-width: 900px)');
function renderPreview() {
  clearTimeout(S.previewTimer);
  if (!S.doc || !S.editor || !document.body.classList.contains('split')) return;
  const p = $('#preview'), ratio = p.scrollTop / Math.max(1, p.scrollHeight - p.clientHeight);
  p.innerHTML = renderRead({ ...S.doc, text: S.editor.getText() }, { lookup: lookupText });
  syncPreview(ratio);
}
function syncPreview(ratio) {
  const p = $('#preview');
  if (ratio == null) { const sc = document.querySelector('#editor .cm-scroller'); if (!sc) return; ratio = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight); }
  p.scrollTop = ratio * (p.scrollHeight - p.clientHeight);
}
function setSplit(on) {
  document.body.classList.toggle('split', on);
  try { localStorage.setItem('split', on ? '1' : ''); } catch {}
  if (on) { renderPreview(); syncPreview(); }
  if (S.editor) S.editor.focus();
}
function toggleSplit() {
  if (!S.editor || document.body.classList.contains('moment-library') || document.body.classList.contains('moment-read')) return;
  if (!document.body.classList.contains('split') && !WIDE.matches) return toast('Preview needs a wider window. ⌘R reads it.');
  setSplit(!document.body.classList.contains('split'));
}

// ⇧⌘E: every document as a .md file in one zip — the safety net.
function exportAll() {
  const files = {}, used = new Set();
  const clean = t => t.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 80);
  for (const d of allDocs().filter(d => !d.deleted && !isBlank(d)).sort((a, b) => b.updated - a.updated)) {
    const dir = d.folder ? (clean(d.folder) || 'Folder') + '/' : '';
    const base = dir + (clean(titleOf(d.text)) || 'Untitled');
    let name = base, n = 2;
    while (used.has(name.toLowerCase())) name = `${base} ${n++}`;
    used.add(name.toLowerCase());
    files[name + '.md'] = [strToU8(d.text), { mtime: new Date(d.updated) }];
  }
  const blob = new Blob([zipSync(files)], { type: 'application/zip' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `writer-${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Exported ${Object.keys(files).length} documents`);
}

// ⌘/: the keys, and nothing else.
const KEYS = [
  ['Write ⇄ Edit', '⌘E'], ['Read', '⌘R'], ['Library (again: back)', '⌘0'], ['New document (same folder)', '⌘N'], ['Move to folder', '⇧⌘M'], ['New folder', '⌥⌘N'], ['Rename · archive a folder (in Library)', 'Return · ⌘⌫'],
  ['Find', '⌘F'], ['Full screen', '⌃⌘F'], ['Close document', '⌘W'], ['Preview beside the text', '⇧⌘P'], ['Print (in Read)', '⌘P'],
  ['Trash (in Library)', '⌘⌫'], ['Undo trash', '⌘Z'], ['Move · open (in Library)', '↑ ↓ Return'],
  ['Bold · italic · link', '⌘B ⌘I ⌘K'], ['Link to a document · embed one', '[[Title]] · /Title'], ['Open the link under the cursor', '⌘↩'], ['Back · forward', '⌘[ ⌘]'], ['Focus sentence ⇄ paragraph (≡ menu: typewriter, off, colours)', '⌘D'], ['Only nouns · verbs · adj · adv · conj (Edit)', '⌘1–⌘5'], ['Export all as Markdown', '⇧⌘E'], ['Rename · format · move, by mouse', 'Right-click'], ['Command palette: any action or document by name', '⌘J'], ['These keys', '⌘/'], ['Back', 'Esc'],
];
function toggleKeys() {
  const k = $('#keys');
  if (!k.hidden) return closeKeys();
  k.innerHTML = '<div class="keybox">' + KEYS.map(([a, b]) => `<div class="krow"><span>${a}</span><kbd>${b}</kbd></div>`).join('') + '</div>';
  k.hidden = false;
}
function closeKeys() {
  $('#keys').hidden = true;
  if (document.body.classList.contains('moment-library')) $('#library input.find').focus();
  else if (S.editor && !document.body.classList.contains('moment-read')) S.editor.focus();
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}

// ⌘N: a new document in the same folder: the one open in the Library, or the open document's.
async function newDocNow() {
  const folder = document.body.classList.contains('moment-library') ? currentFolder() : (S.doc && S.doc.folder) || null;
  await closeDoc(); await openDoc(newDoc(folder));
}

async function openDoc(d, mode = 'write') {
  if (S.doc && S.doc !== d) await closeDoc(); else await saveNow();
  if (S.editor) { keepCursor(); S.editor.destroy(); }
  S.doc = d;
  S.docs.set(d.id, d);
  try { localStorage.setItem('lastDoc', d.id); } catch {}
  let cursor = null;
  try { const c = JSON.parse(sessionStorage.getItem('cursor') || 'null'); if (c && c.id === d.id) cursor = c; } catch {}
  if (!cursor) { const h = cursors()[d.id]; cursor = h != null ? { anchor: h, head: h } : { anchor: d.text.length, head: d.text.length }; }   // where you left it, else the end
  S.editor = createEditor({
    parent: $('#editor'),
    text: d.text,
    cursor,
    onChange: () => { lastKey = Date.now(); scheduleSave(); updateCounter(); if (S.editor && S.editor.mode === 'edit') updateStatus(); clearTimeout(S.previewTimer); S.previewTimer = setTimeout(renderPreview, 250); setTitle(); },
    onModeChange: m => { setMoment(m); if (m === 'edit') updateStatus(); },
    titles: linkTitles,
    onOpenLink: openLink,
    focusUnit: (() => { try { return localStorage.getItem('focusUnit'); } catch { return null; } })(),
    opts: editorOpts(),
    onCursor: markBlock,
    onFocusUnitChange: u => { try { localStorage.setItem('focusUnit', u); } catch {} if (u !== 'off') { V.lastFocus = u; saveView(); } toast({ paragraph: 'Focus: paragraph', typewriter: 'Typewriter: nothing fades', off: 'Focus off' }[u] || 'Focus: sentence'); },
  });
  if (mode !== 'write') S.editor.setMode(mode);
  markBlock(S.editor.blockKind); updateCounter();
  setMoment(S.editor.mode);
  S.editor.focus();
  document.querySelector('#editor .cm-scroller').addEventListener('scroll', () => { if (document.body.classList.contains('split')) syncPreview(); }, { passive: true });
  renderPreview();
}

/* ---------- updates: reload to the new version only while you're not typing ---------- */
function setupUpdates() {
  if (!('serviceWorker' in navigator) || !(location.protocol === 'https:' || location.hostname === 'localhost')) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    const check = () => reg.update().catch(() => {});
    setInterval(check, 15 * 60 * 1000);
    window.addEventListener('focus', check);
  }).catch(() => {});
  let pending = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || pending) return;
    pending = true;
    const tryReload = async () => {
      const quiet = Date.now() - lastKey > 4000 || document.hidden || !document.hasFocus();
      if (!quiet) return setTimeout(tryReload, 1500);
      await saveNow(); rememberCursor();
      setTimeout(() => location.reload(), 150);
    };
    tryReload();
  });
}

/* ---------- ⌘J command palette (as in iA 8): every action and every document, by name ---------- */
const fold = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function commands() {
  const ed = S.editor, b = document.body.classList, inRead = b.contains('moment-read'), u = ed ? ed.focusUnit : null;
  const inText = fn => async () => { if (!S.editor) return; if (b.contains('moment-read')) leaveRead(); if (b.contains('moment-library')) setMoment(S.editor.mode); S.editor.focus(); fn(); };
  const fmt = k => inText(() => S.editor.format(k));
  const list = [
    ['New document', '⌘N', newDocNow], ['New folder', '⌥⌘N', newFolder], ['Library', '⌘0', toggleLib],
    ed && ['Write', '⌘E', inText(() => S.editor.setMode('write')), !inRead && ed.mode === 'write'],
    ed && ['Edit · everything at once', '⌘E', inText(() => S.editor.setMode('edit')), !inRead && ed.mode === 'edit'],
    ed && ['Read', '⌘R', toggleRead, inRead],
    ed && ['Preview beside the text', '⇧⌘P', toggleSplit, b.contains('split')],
    ed && ['Move to folder…', '⇧⌘M', () => openMove()],
    ed && ['Close document', '⌘W', async () => { await closeDoc(); showLib(); }],
    ed && ['Move document to trash', '', () => trashDoc(S.doc.id).then(() => showLib())],
    ['Find', '⌘F', () => menuAction('find')], ['Full screen', '⌃⌘F', toggleFullscreen],
    ['Back', '⌘[', () => history(-1)], ['Forward', '⌘]', () => history(1)],
    ed && inRead && ['Print', '⌘P', () => window.print()],
    ['Export all as Markdown', '⇧⌘E', exportAll], ['Keys', '⌘/', toggleKeys],
    ed && ['Focus: sentence', '⌘D', inText(() => S.editor.setFocusUnit('sentence')), u === 'sentence'],
    ed && ['Focus: paragraph', '⌘D', inText(() => S.editor.setFocusUnit('paragraph')), u === 'paragraph'],
    ed && ['Focus: typewriter (nothing fades)', '', inText(() => S.editor.setFocusUnit('typewriter')), u === 'typewriter'],
    ed && ['Focus off', '', inText(() => S.editor.setFocusUnit('off')), u === 'off'],
    ['Show syntax: all', '', () => { V.syn = SYN.map(x => x[0]); applyView(); }, V.syn.length === SYN.length],
    ['Show syntax: none', '', () => { V.syn = []; applyView(); }, !V.syn.length],
    ...SYN.map(([k, label]) => ['Show syntax: ' + label.toLowerCase(), '', () => { V.syn = flip(V.syn, k); applyView(); }, V.syn.includes(k)]),
    ['Style check: all', '', () => { V.sty = STY.map(x => x[0]); applyView(); }, V.sty.length === STY.length],
    ['Style check: none', '', () => { V.sty = []; applyView(); }, !V.sty.length],
    ...STY.map(([k, label]) => ['Style check: ' + label.toLowerCase(), '', () => { V.sty = flip(V.sty, k); applyView(); }, V.sty.includes(k)]),
    ...(ed ? [
      ['Body text', '', fmt('body')], ...[1, 2, 3, 4, 5, 6].map(n => ['Heading ' + n, '#'.repeat(n), fmt('h' + n)]),
      ['List', '-', fmt('list')], ['Numbered list', '1.', fmt('olist')], ['Task list', '- [ ]', fmt('task')], ['Blockquote', '>', fmt('quote')],
      ['Bold', '⌘B', fmt('bold')], ['Italic', '⌘I', fmt('italic')], ['Strikethrough', '~~', fmt('strike')], ['Link', '⌘K', fmt('link')],
      ['Wikilink', '[[ ]]', fmt('wikilink')], ['Footnote', '[^1]', fmt('footnote')], ['Table', '', fmt('table')], ['Table of contents', '{{TOC}}', fmt('toc')],
      ...STATS.map(([k]) => ['Counter shows ' + statLabel(k, { chars: 0, charsNoSpace: 0, words: 2, sentences: 2, seconds: 0, tasks: { done: 0, total: 0 } }).replace(/^[\d:]+( of \d+)? /, ''), '', () => { V.stat = k; saveView(); updateCounter(); }, V.stat === k]),
    ] : []),
  ];
  return list.filter(Boolean).map(([label, key, run, on]) => ({ label, key, run, on: !!on }));
}
let palSel = 0, palItems = [], palReturn = null;
function paletteResults(q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const score = label => {
    const l = fold(label);
    if (!words.every(w => l.includes(w))) return -1;
    const w0 = words[0] || '';
    return l.startsWith(w0) ? 3 : new RegExp('(^|[\\s:·(])' + w0.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(l) ? 2 : 1;
  };
  const cmds = commands().map(c => ({ ...c, s: score(c.label) })).filter(c => c.s >= 0);
  if (!words.length) return cmds;
  const docs = allDocs().filter(d => !d.deleted && !isBlank(d) && (!S.doc || d.id !== S.doc.id))
    .map(d => ({ label: titleOf(d.text), key: d.folder || '', doc: true, run: () => openById(d.id), s: score(titleOf(d.text) + ' ' + (d.folder || '')) }))
    .filter(d => d.s >= 0).sort((a, b) => b.s - a.s).slice(0, 8);
  cmds.sort((a, b) => b.s - a.s);
  // A document whose title starts with what you typed comes first; otherwise commands lead.
  return [...docs.filter(d => d.s === 3), ...cmds, ...docs.filter(d => d.s < 3)];
}
function renderPalette() {
  palItems = paletteResults($('#palette input').value);
  palSel = Math.max(0, Math.min(palSel, palItems.length - 1));
  const escH = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  $('#palette .opts').innerHTML = palItems.length ? palItems.map((it, i) => `<div class="opt${i === palSel ? ' sel' : ''}${it.on ? ' on' : ''}${it.doc ? ' doc' : ''}" data-i="${i}"><span>${it.doc ? '↗ ' : ''}${escH(it.label)}</span><kbd>${escH(it.key || '')}</kbd></div>`).join('') : '<div class="none">Nothing matches.</div>';
  const s = $('#palette .opt.sel'); if (s) s.scrollIntoView({ block: 'nearest' });
}
function openPalette() {
  const p = $('#palette'); if (!p.hidden) return closePalette();
  palReturn = document.activeElement;
  p.hidden = false; palSel = 0;
  const input = $('#palette input'); input.value = ''; renderPalette(); input.focus();
}
function closePalette(refocus = true) {
  $('#palette').hidden = true;
  if (refocus) { if (palReturn && palReturn.isConnected && palReturn !== document.body) palReturn.focus(); else if (S.editor) S.editor.focus(); }
}
function runPalette(i) { const it = palItems[i]; if (!it) return; closePalette(); it.run(); }
$('#palette input').addEventListener('input', () => { palSel = 0; renderPalette(); });
$('#palette input').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); palSel = Math.max(0, Math.min(palItems.length - 1, palSel + (e.key === 'ArrowDown' ? 1 : -1))); renderPalette(); }
  else if (e.key === 'Enter') { e.preventDefault(); runPalette(palSel); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePalette(); }
});
$('#palette .opts').addEventListener('pointerdown', e => { const o = e.target.closest('.opt'); if (o) { e.preventDefault(); runPalette(+o.dataset.i); } });
$('#palette').addEventListener('pointerdown', e => { if (e.target.id === 'palette') closePalette(); });

// App-level keys, in the capture phase so they win over the editor.
window.addEventListener('keydown', e => {
  lastKey = Date.now();
  if (menuOpen()) return;                       // the right-click menu has the keys
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape' && !$('#keys').hidden) { e.preventDefault(); e.stopPropagation(); closeKeys(); return; }
  if (e.key === 'Escape' && document.body.classList.contains('moment-read')) { e.preventDefault(); leaveRead(); return; }
  if (!$('#move').hidden) return;
  if (!$('#palette').hidden) { if (mod && e.code === 'KeyJ') { e.preventDefault(); e.stopPropagation(); closePalette(); } return; }
  if (mod && e.altKey && e.code === 'KeyN') { e.preventDefault(); e.stopPropagation(); newFolder(); return; }
  if (!mod || e.altKey) return;
  const go = fn => { e.preventDefault(); e.stopPropagation(); fn(); };
  const inLib = document.body.classList.contains('moment-library');
  if (e.code === 'KeyF' && e.ctrlKey && e.metaKey) go(toggleFullscreen);
  else if (e.code === 'KeyE' && e.shiftKey) go(exportAll);
  else if (e.code === 'Slash') go(toggleKeys);
  else if (e.code === 'KeyJ' && !e.shiftKey) go(openPalette);
  else if (e.code === 'Digit0' && !e.shiftKey) go(toggleLib);
  else if (e.code === 'KeyM' && e.shiftKey) go(openMove);          // ⌘M is macOS's minimise
  else if ((e.code === 'BracketLeft' || e.code === 'BracketRight') && !e.shiftKey && !document.body.classList.contains('moment-read')) go(() => history(e.code === 'BracketLeft' ? -1 : 1));
  else if (e.code === 'KeyN' && !e.shiftKey) go(newDocNow);
  else if (e.code === 'KeyW' && !e.shiftKey) go(async () => { if (!inLib) { await closeDoc(); showLib(); } });
  else if (e.code === 'KeyR' && !e.shiftKey) go(toggleRead);
  else if (e.code === 'KeyP' && e.shiftKey) go(toggleSplit);
  else if (e.code === 'KeyP' && !e.shiftKey && document.body.classList.contains('moment-read')) go(() => window.print());
  else if (e.code === 'KeyZ' && !e.shiftKey && inLib && undo) { const u = undo; undo = null; go(u); }
  else if (e.code === 'KeyF' && !e.shiftKey && inLib) go(() => { $('#library input.find').select(); });
  else if (/^Digit[1-5]$/.test(e.code) && !e.shiftKey && document.body.classList.contains('moment-edit')) go(() => setFilter(POS[+e.code.slice(5) - 1][0]));
}, true);

/* ---------- right-click menus: every action with its key, so you can click before you know the keys ---------- */
const COARSE = window.matchMedia('(pointer: coarse)');
const backToLib = () => { const i = $('#library input.find'); if (i && document.body.classList.contains('moment-library')) i.focus(); };

// Rename a document = rewrite its first line (a heading keeps its #).
async function renameDoc(id, title) {
  const d = S.docs.get(id); if (!d) return;
  title = title.replace(/\s*\n\s*/g, ' ').trim(); if (!title) return;
  const nl = d.text.indexOf('\n'), first = nl < 0 ? d.text : d.text.slice(0, nl), rest = nl < 0 ? '' : d.text.slice(nl);
  const m = first.match(/^(#{1,6}\s+)/);
  const text = (m ? m[1] : '') + title + rest;
  if (text === d.text) return;
  if (S.doc && S.doc.id === id && S.editor) { S.editor.replaceText(text); await saveNow(); }
  else { d.text = text; d.updated = Date.now(); await store.put(d); announce(d); }
  refreshLibrary(allDocs(), id, S.folders); setTitle();
}

function libraryMenu(what, x, y) {
  let items;
  if (what.type === 'doc') {
    const id = what.id;
    items = [
      { label: 'Open', key: '↩', run: () => openById(id) },
      { label: 'Rename', run: () => startRename('d:' + id) },
      { label: 'Move to folder…', key: '⇧⌘M', run: () => openMove(id) },
      null,
      { label: 'Move to trash', key: '⌘⌫', run: () => trashDoc(id).then(backToLib) },
    ];
  } else if (what.type === 'folder') {
    const name = what.name;
    items = [
      { label: 'New document here', key: '⌘N', run: async () => { await closeDoc(); await openDoc(newDoc(name)); } },
      { label: 'Rename', key: '↩', run: () => startRename('f:' + name) },
      { label: what.archived ? 'Bring back from archive' : 'Archive', key: '⌘⌫', run: () => onFolder({ type: 'archive', name }).then(backToLib) },
      null,
      { label: 'New folder', key: '⌥⌘N', run: newFolder },
    ];
  } else {
    items = [
      { label: 'New document', key: '⌘N', run: newDocNow },
      { label: 'New folder', key: '⌥⌘N', run: newFolder },
    ];
  }
  showMenu(x, y, items, { onClose: backToLib });
}

function textMenu(x, y) {
  const ed = S.editor, has = !!ed.selectedText, m = ed.mode, f = k => () => ed.format(k);
  const copy = () => navigator.clipboard.writeText(ed.selectedText).catch(() => document.execCommand('copy'));
  showMenu(x, y, [
    { label: 'Cut', key: '⌘X', disabled: !has, run: async () => { await copy(); ed.insert(''); } },
    { label: 'Copy', key: '⌘C', disabled: !has, run: async () => { await copy(); ed.focus(); } },
    { label: 'Paste', key: '⌘V', run: async () => { try { ed.insert(await navigator.clipboard.readText()); } catch { ed.focus(); toast('Paste with ⌘V'); } } },
    null,
    { label: 'Bold', key: '⌘B', run: f('bold') },
    { label: 'Italic', key: '⌘I', run: f('italic') },
    { label: 'Strikethrough', key: '~~', run: f('strike') },
    { label: 'Link', key: '⌘K', run: f('link') },
    { label: 'Heading', key: '#', run: f('heading') },
    { label: 'List', key: '-', run: f('list') },
    { label: 'Quote', key: '>', run: f('quote') },
    null,
    { label: m === 'write' ? 'Edit · syntax and style' : 'Back to Write', key: '⌘E', run: () => { ed.setMode(m === 'write' ? 'edit' : 'write'); ed.focus(); } },
    { label: 'Read', key: '⌘R', run: toggleRead },
    ...(WIDE.matches ? [{ label: document.body.classList.contains('split') ? 'Hide preview' : 'Preview beside', key: '⇧⌘P', run: toggleSplit }] : []),
    null,
    { label: 'Right-click again for Chrome’s menu', disabled: true },
  ], { onClose: () => ed.focus() });
}

$('#editor').addEventListener('contextmenu', e => {
  if (!S.editor || COARSE.matches || document.body.classList.contains('moment-read')) return;
  const a = menuAt();
  if (a && Math.abs(a.x - e.clientX) < 8 && Math.abs(a.y - e.clientY) < 8) { closeMenu(false); return; }   // second right-click: Chrome's own menu (spelling)
  e.preventDefault();
  if (document.body.classList.contains('moment-library')) setMoment(S.editor.mode);
  textMenu(e.clientX, e.clientY);
});

/* ---------- chrome: top bar and counts are there until you type; typing also closes the sidebar (focus mode).
   A mouse nudge brings back the bar and counts; ⌘0 or the bar's button brings back the sidebar. ---------- */
const HOVER = window.matchMedia('(hover: hover) and (pointer: fine)');
let barTimer = 0;
const bar = $('#topbar');
function showBar(on) {
  clearTimeout(barTimer);
  if (on) { bar.classList.add('show'); renderBar(); }
  else barTimer = setTimeout(() => { if (!$('#topbar .tb-menu').hidden) return; bar.classList.remove('show'); }, 0);
}
function setTyping(on) {
  const b = document.body.classList;
  if (on === b.contains('typing')) { if (!on && HOVER.matches && !bar.classList.contains('show')) showBar(true); return; }
  b.toggle('typing', on);
  if (on) {
    $('#topbar .tb-menu').hidden = true; showBar(false);
    if (b.contains('side') && !b.contains('moment-library')) b.remove('side');   // focus mode: the text takes the whole window
  }
  else if (HOVER.matches) showBar(true);
}
function renderBar() {
  $('#topbar .tb-title').textContent = S.doc && S.editor && !document.body.classList.contains('moment-library') ? titleOf(S.editor.getText()) : (document.body.classList.contains('moment-library') ? 'Library' : '');
  $('#topbar [data-a="back"]').disabled = !nav.back.length;
  $('#topbar [data-a="fwd"]').disabled = !nav.fwd.length;
  $('#topbar [data-a="preview"]').classList.toggle('on', document.body.classList.contains('split'));
  $('#topbar [data-a="side"]').classList.toggle('on', document.body.classList.contains('side'));
  $('#topbar [data-a="focus"]').classList.toggle('on', !!S.editor && S.editor.focusUnit !== 'off');
}
const MENU = () => {
  const m = S.editor ? S.editor.mode : 'write', u = S.editor ? S.editor.focusUnit : 'sentence', read = document.body.classList.contains('moment-read');
  return [
    { m: 'focus', label: 'Focus mode', head: true, on: u !== 'off', key: '' },
    { m: 'sentence', label: 'Sentence', on: u === 'sentence', key: '⌘D' }, { m: 'paragraph', label: 'Paragraph', on: u === 'paragraph', key: '⌘D' }, { m: 'typewriter', label: 'Typewriter', on: u === 'typewriter' },
    null,
    { m: 'syn', label: 'Show syntax', head: true, on: V.syn.length > 0 },
    ...SYN.map(([k, label]) => ({ m: 'syn:' + k, label, on: V.syn.includes(k), cls: 'c-' + k })),
    null,
    { m: 'sty', label: 'Style check', head: true, on: V.sty.length > 0 },
    ...STY.map(([k, label]) => ({ m: 'sty:' + k, label, on: V.sty.includes(k) })),
    null,
    { m: 'write', label: 'Write', key: '⌘E', on: !read && m === 'write' }, { m: 'edit', label: 'Edit · everything at once', key: '⌘E', on: !read && m === 'edit' }, { m: 'read', label: 'Read', key: '⌘R', on: read },
    null,
    { m: 'find', label: 'Find', key: '⌘F' }, { m: 'newfolder', label: 'New folder', key: '⌥⌘N' }, { m: 'export', label: 'Export all as Markdown', key: '⇧⌘E' }, { m: 'palette', label: 'Command palette', key: '⌘J' }, { m: 'keys', label: 'Keys', key: '⌘/' },
  ];
};
function toggleMenu() {
  const box = $('#topbar .tb-menu');
  if (!box.hidden) { box.hidden = true; return; }
  renderMenu(); box.hidden = false;
}
function renderMenu() {
  $('#topbar .tb-menu').innerHTML = MENU().map(x => x ? `<button data-m="${x.m}" class="${[x.on ? 'on' : '', x.head ? 'head' : 'sub', x.cls || ''].join(' ')}"><span>${x.label}</span><kbd>${x.key || ''}</kbd></button>` : '<hr>').join('');
}
// Switches keep the menu open (several at once, as in iA); actions close it.
function toggleFocus() {
  if (!S.editor) return;
  S.editor.setFocusUnit(S.editor.focusUnit === 'off' ? (V.lastFocus || 'sentence') : 'off');
}
function menuSwitch(a) {
  if (a === 'focus') toggleFocus();
  else if (a === 'sentence' || a === 'paragraph') { if (S.editor) S.editor.setFocusUnit(a); }
  else if (a === 'typewriter') { if (S.editor) S.editor.setFocusUnit('typewriter'); }
  else if (a === 'syn') { V.syn = V.syn.length ? [] : SYN.map(x => x[0]); applyView(); }
  else if (a === 'sty') { V.sty = V.sty.length ? [] : STY.map(x => x[0]); applyView(); }
  else if (a.startsWith('syn:')) { V.syn = flip(V.syn, a.slice(4)); applyView(); }
  else if (a.startsWith('sty:')) { V.sty = flip(V.sty, a.slice(4)); applyView(); }
  else return false;
  if (!$('#topbar .tb-menu').hidden) renderMenu();
  if (S.editor && !document.body.classList.contains('moment-library')) S.editor.focus();
  return true;
}
async function menuAction(a) {
  if (menuSwitch(a)) return;
  $('#topbar .tb-menu').hidden = true;
  if (document.body.classList.contains('moment-read') && a !== 'read' && a !== 'keys' && a !== 'export') leaveRead();
  if (a === 'write' || a === 'edit') { if (S.editor) { if (document.body.classList.contains('moment-library')) { setMoment(S.editor.mode); } S.editor.setMode(a); S.editor.focus(); } }
  else if (a === 'read') toggleRead();
  else if (a === 'find') { if (document.body.classList.contains('moment-library')) $('#library input.find').select(); else if (S.editor) S.editor.find(); }
  else if (a === 'newfolder') newFolder();
  else if (a === 'export') exportAll();
  else if (a === 'keys') toggleKeys();
  else if (a === 'palette') openPalette();
}
let moved = 0, lastXY = null;
document.addEventListener('mousemove', e => {
  if (lastXY) moved += Math.abs(e.clientX - lastXY[0]) + Math.abs(e.clientY - lastXY[1]);
  lastXY = [e.clientX, e.clientY];
  if (moved > 6) { moved = 0; setTyping(false); }   // a nudge of the trackpad, not a twitch
}, { passive: true });
document.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') setTyping(false); });
bar.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });   // keep the cursor in the text
bar.addEventListener('click', e => {
  const m = e.target.closest('[data-m]'); if (m) { menuAction(m.dataset.m); return; }
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a;
  if (a === 'menu') toggleMenu();
  else if (a === 'focus') { toggleFocus(); }
  else if (a === 'find') menuAction('find');
  else if (a === 'side') toggleSide();
  else if (a === 'back' || a === 'fwd') history(a === 'back' ? -1 : 1);
  else if (a === 'preview') toggleSplit();
  setTimeout(renderBar, 50);
});
// Typing in the text makes everything else go away.
window.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey && e.key.length !== 1) return;
  if (!e.target.closest || !e.target.closest('#editor')) return;
  if (e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Tab' || e.key === 'Process') { moved = 0; setTyping(true); }
});
document.addEventListener('pointerdown', e => { if (!bar.contains(e.target)) { $('#topbar .tb-menu').hidden = true; } });

const fbar = $('#fbar');
fbar.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });   // keep the cursor in the text
fbar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !S.editor) return;
  if (document.body.classList.contains('moment-library')) setMoment(S.editor.mode);
  if (b.dataset.pop) return barPop(b.dataset.pop, b);
  S.editor.format(b.dataset.f);
});

// {{TOC}} links scroll inside Read or Preview instead of changing the address.
for (const sel of ['#read', '#preview']) $(sel).addEventListener('click', e => {
  const w = e.target.closest('a.wikilink');
  if (w) { e.preventDefault(); if (sel === '#read') leaveRead(); openLink(w.dataset.wiki); return; }
  const a = e.target.closest('a[href^="#"]'); if (!a) return;
  e.preventDefault();
  const t = $(sel).querySelector('[id="' + CSS.escape(decodeURIComponent(a.getAttribute('href').slice(1))) + '"]');
  if (t) t.scrollIntoView({ block: 'start', behavior: 'smooth' });
});

// Taps on the filter pills and the touch format bar must not steal the editor's focus.
for (const sel of ['#status', '#fmt']) $(sel).addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
$('#status').addEventListener('click', e => { const b = e.target.closest('.pill'); if (b) setFilter(b.dataset.pos); });
$('#fmt').addEventListener('click', e => { const b = e.target.closest('button'); if (b && S.editor) S.editor.format(b.dataset.f); });
// Keep the touch bar on top of the on-screen keyboard.
if (window.visualViewport) {
  const place = () => document.documentElement.style.setProperty('--kb', Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) + 'px');
  visualViewport.addEventListener('resize', place); visualViewport.addEventListener('scroll', place);
}
// Each document reopens where you left the cursor (kept on this device only).
function cursors() { try { return JSON.parse(localStorage.getItem('cursors') || '{}'); } catch { return {}; } }
function keepCursor() {
  if (!S.doc || !S.editor) return;
  const all = cursors(); delete all[S.doc.id]; all[S.doc.id] = S.editor.selection.head;
  const ids = Object.keys(all); for (const id of ids.slice(0, Math.max(0, ids.length - 300))) delete all[id];
  try { localStorage.setItem('cursors', JSON.stringify(all)); } catch {}
}
function rememberCursor() {                 // a reload (update, or ⌘R in the browser) puts you back where you were
  keepCursor();
  try { if (S.doc && S.editor) sessionStorage.setItem('cursor', JSON.stringify({ id: S.doc.id, ...S.editor.selection })); } catch {}
}
window.addEventListener('pagehide', () => { rememberCursor(); saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { rememberCursor(); saveNow(); } else resync(); });
window.addEventListener('focus', () => { resync(); });

async function boot() {
  await store.open();
  try { await migrateOldNotes(); } catch (err) { console.warn('Migration stopped', err); }   // never block opening the app
  for (const d of await store.all()) S.docs.set(d.id, d);
  await loadFolders();
  const live = [...S.docs.values()].filter(d => !d.deleted).sort((a, b) => b.updated - a.updated);
  wireLibrary({ onEscape: () => { if (S.doc && S.editor) { setMoment(S.editor.mode); S.editor.focus(); } } });
  let last = null; try { last = S.docs.get(localStorage.getItem('lastDoc')); } catch {}
  if (last && !last.deleted) await openDoc(last);
  else if (!live.length) await openDoc(newDoc());
  else showLib();
  try { if (localStorage.getItem('split') && WIDE.matches) setSplit(true); } catch {}
  setupUpdates();
  applyView();
  if (HOVER.matches) showBar(true);
  window.__ready = true;
}
boot();
