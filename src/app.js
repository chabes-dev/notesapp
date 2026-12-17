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
import { showLibrary, refreshLibrary, wireLibrary } from './library.js';

const $ = s => document.querySelector(s);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const S = { docs: new Map(), doc: null, editor: null, saveTimer: 0, statTimer: 0, previewTimer: 0 };
const bc = 'BroadcastChannel' in window ? new BroadcastChannel('writer') : null;   // keeps several windows in step
const announce = d => { try { bc && bc.postMessage({ t: 'doc', doc: d }); } catch {} };
let lastKey = 0;

function setMoment(m) {
  document.body.className = document.body.className.replace(/\bmoment-\w+/g, '').trim() + ' moment-' + m;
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
if (bc) bc.onmessage = e => { if (e.data && e.data.t === 'doc' && e.data.doc) adopt(e.data.doc); };
async function resync() {                     // after sleep, or a message this window missed
  for (const d of await store.all()) adopt(d);
}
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
function updateStatus() {
  clearTimeout(S.statTimer);
  S.statTimer = setTimeout(() => {
    if (!S.editor) return;
    if (!$('#status .count')) renderStatus();
    const { words, minutes } = stats(S.editor.getText());
    $('#status .count').textContent = `${words} words · ${minutes} min`;
  }, 150);
}

/* ---------- documents ---------- */
function newDoc() {
  const now = Date.now();
  const d = { id: uid(), text: '', created: now, updated: now, lang: null, folder: null, deleted: 0 };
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
    S.editor.destroy(); S.editor = null; S.doc = null;
    if (d && isBlank(d)) { S.docs.delete(d.id); await store.del(d.id); }
  }
  try { localStorage.removeItem('lastDoc'); } catch {}
}
async function showLib() {
  if (S.editor) await saveNow();
  setMoment('library');
  showLibrary(allDocs(), { selectedId: S.doc ? S.doc.id : undefined, onOpen: openById, onTrash: trashDoc });
}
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
  r.innerHTML = renderRead(S.doc);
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
  p.innerHTML = renderRead({ ...S.doc, text: S.editor.getText() });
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
  for (const d of allDocs().filter(d => !d.deleted && !isBlank(d)).sort((a, b) => b.updated - a.updated)) {
    const base = titleOf(d.text).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 80) || 'Untitled';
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
  ['Write ⇄ Edit', '⌘E'], ['Read', '⌘R'], ['Library', '⌘0'], ['New document', '⌘N'],
  ['Find', '⌘F'], ['Full screen', '⌃⌘F'], ['Close document', '⌘W'], ['Preview beside the text', '⇧⌘P'], ['Print (in Read)', '⌘P'],
  ['Trash (in Library)', '⌘⌫'], ['Undo trash', '⌘Z'], ['Move · open (in Library)', '↑ ↓ Return'],
  ['Bold · italic · link', '⌘B ⌘I ⌘K'], ['Focus sentence ⇄ paragraph', '⌘D'], ['Only nouns · verbs · adj · adv · conj (Edit)', '⌘1–⌘5'], ['Export all as Markdown', '⇧⌘E'], ['These keys', '⌘/'], ['Back', 'Esc'],
];
function toggleKeys() {
  const k = $('#keys');
  if (!k.hidden) return closeKeys();
  k.innerHTML = '<div class="keybox">' + KEYS.map(([a, b]) => `<div class="krow"><span>${a}</span><kbd>${b}</kbd></div>`).join('') + '</div>';
  k.hidden = false;
}
function closeKeys() {
  $('#keys').hidden = true;
  if (document.body.classList.contains('moment-library')) $('#library input').focus();
  else if (S.editor && !document.body.classList.contains('moment-read')) S.editor.focus();
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}

async function newDocNow() { await closeDoc(); await openDoc(newDoc()); }

async function openDoc(d, mode = 'write') {
  if (S.doc && S.doc !== d) await closeDoc(); else await saveNow();
  if (S.editor) S.editor.destroy();
  S.doc = d;
  S.docs.set(d.id, d);
  try { localStorage.setItem('lastDoc', d.id); } catch {}
  let cursor = null;
  try { const c = JSON.parse(sessionStorage.getItem('cursor') || 'null'); if (c && c.id === d.id) cursor = c; } catch {}
  S.editor = createEditor({
    parent: $('#editor'),
    text: d.text,
    cursor,
    onChange: () => { lastKey = Date.now(); scheduleSave(); if (S.editor && S.editor.mode === 'edit') updateStatus(); clearTimeout(S.previewTimer); S.previewTimer = setTimeout(renderPreview, 250); },
    onModeChange: m => { setMoment(m); if (m === 'edit') updateStatus(); },
    focusUnit: (() => { try { return localStorage.getItem('focusUnit'); } catch { return null; } })(),
    onFocusUnitChange: u => { try { localStorage.setItem('focusUnit', u); } catch {} toast(u === 'paragraph' ? 'Focus: paragraph' : 'Focus: sentence'); },
  });
  if (mode !== 'write') S.editor.setMode(mode);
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

// App-level keys, in the capture phase so they win over the editor.
window.addEventListener('keydown', e => {
  lastKey = Date.now();
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape' && !$('#keys').hidden) { e.preventDefault(); e.stopPropagation(); closeKeys(); return; }
  if (e.key === 'Escape' && document.body.classList.contains('moment-read')) { e.preventDefault(); leaveRead(); return; }
  if (!mod || e.altKey) return;
  const go = fn => { e.preventDefault(); e.stopPropagation(); fn(); };
  const inLib = document.body.classList.contains('moment-library');
  if (e.code === 'KeyF' && e.ctrlKey && e.metaKey) go(toggleFullscreen);
  else if (e.code === 'KeyE' && e.shiftKey) go(exportAll);
  else if (e.code === 'Slash') go(toggleKeys);
  else if (e.code === 'Digit0' && !e.shiftKey) go(showLib);
  else if (e.code === 'KeyN' && !e.shiftKey) go(newDocNow);
  else if (e.code === 'KeyW' && !e.shiftKey) go(async () => { if (!inLib) { await closeDoc(); showLib(); } });
  else if (e.code === 'KeyR' && !e.shiftKey) go(toggleRead);
  else if (e.code === 'KeyP' && e.shiftKey) go(toggleSplit);
  else if (e.code === 'KeyP' && !e.shiftKey && document.body.classList.contains('moment-read')) go(() => window.print());
  else if (e.code === 'KeyZ' && !e.shiftKey && inLib && undo) { const u = undo; undo = null; go(u); }
  else if (e.code === 'KeyF' && !e.shiftKey && inLib) go(() => { $('#library input').select(); });
  else if (/^Digit[1-5]$/.test(e.code) && !e.shiftKey && document.body.classList.contains('moment-edit')) go(() => setFilter(POS[+e.code.slice(5) - 1][0]));
}, true);

// Taps on the filter pills and the touch format bar must not steal the editor's focus.
for (const sel of ['#status', '#fmt']) $(sel).addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
$('#status').addEventListener('click', e => { const b = e.target.closest('.pill'); if (b) setFilter(b.dataset.pos); });
$('#fmt').addEventListener('click', e => { const b = e.target.closest('button'); if (b && S.editor) S.editor.format(b.dataset.f); });
// Keep the touch bar on top of the on-screen keyboard.
if (window.visualViewport) {
  const place = () => document.documentElement.style.setProperty('--kb', Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) + 'px');
  visualViewport.addEventListener('resize', place); visualViewport.addEventListener('scroll', place);
}
function rememberCursor() {                 // a reload (update, or ⌘R in the browser) puts you back where you were
  try { if (S.doc && S.editor) sessionStorage.setItem('cursor', JSON.stringify({ id: S.doc.id, ...S.editor.selection })); } catch {}
}
window.addEventListener('pagehide', () => { rememberCursor(); saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { rememberCursor(); saveNow(); } else resync(); });
window.addEventListener('focus', () => { resync(); });

async function boot() {
  await store.open();
  try { await migrateOldNotes(); } catch (err) { console.warn('Migration stopped', err); }   // never block opening the app
  for (const d of await store.all()) S.docs.set(d.id, d);
  const live = [...S.docs.values()].filter(d => !d.deleted).sort((a, b) => b.updated - a.updated);
  wireLibrary({ onEscape: () => { if (S.doc && S.editor) { setMoment(S.editor.mode); S.editor.focus(); } } });
  let last = null; try { last = S.docs.get(localStorage.getItem('lastDoc')); } catch {}
  if (last && !last.deleted) await openDoc(last);
  else if (!live.length) await openDoc(newDoc());
  else showLib();
  try { if (localStorage.getItem('split') && WIDE.matches) setSplit(true); } catch {}
  setupUpdates();
  window.__ready = true;
}
boot();
