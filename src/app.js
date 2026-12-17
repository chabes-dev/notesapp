import './styles.css';
import { store, migrateOldNotes } from './db.js';
import { createEditor } from './editor.js';
import { stats } from './text.js';
import { detectLang } from './analyze.js';

const $ = s => document.querySelector(s);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const S = { docs: new Map(), doc: null, editor: null, saveTimer: 0, statTimer: 0 };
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
  d.text = text; d.updated = Date.now(); d.lang = detectLang(text.slice(0, 4000));
  await store.put(d);
}
function scheduleSave() { clearTimeout(S.saveTimer); S.saveTimer = setTimeout(saveNow, 400); }

function updateStatus() {
  clearTimeout(S.statTimer);
  S.statTimer = setTimeout(() => {
    if (!S.editor) return;
    const { words, minutes } = stats(S.editor.getText());
    $('#status').textContent = `${words} words · ${minutes} min`;
  }, 150);
}

/* ---------- documents ---------- */
function newDoc() {
  const now = Date.now();
  const d = { id: uid(), text: '', created: now, updated: now, lang: null, folder: null, deleted: 0 };
  S.docs.set(d.id, d);
  return d;
}
async function openDoc(d, mode = 'write') {
  await saveNow();
  if (S.editor) S.editor.destroy();
  S.doc = d;
  try { localStorage.setItem('lastDoc', d.id); } catch {}
  S.editor = createEditor({
    parent: $('#editor'),
    text: d.text,
    onChange: () => { lastKey = Date.now(); scheduleSave(); if (S.editor && S.editor.mode === 'edit') updateStatus(); },
    onModeChange: m => { setMoment(m); if (m === 'edit') updateStatus(); },
  });
  if (mode !== 'write') S.editor.setMode(mode);
  setMoment(S.editor.mode);
  S.editor.focus();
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
      await saveNow();
      setTimeout(() => location.reload(), 150);
    };
    tryReload();
  });
}

window.addEventListener('keydown', () => { lastKey = Date.now(); }, true);
window.addEventListener('pagehide', () => { saveNow(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });

async function boot() {
  await store.open();
  await migrateOldNotes();
  for (const d of await store.all()) S.docs.set(d.id, d);
  const live = [...S.docs.values()].filter(d => !d.deleted).sort((a, b) => b.updated - a.updated);
  let last = null; try { last = S.docs.get(localStorage.getItem('lastDoc')); } catch {}
  await openDoc(last && !last.deleted ? last : live[0] || newDoc());
  setupUpdates();
  window.__ready = true;
}
boot();
