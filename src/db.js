// Storage: IndexedDB 'writer' on this computer only. Documents are plain Markdown.
// The notes app's database ('notes-app') is only ever read, never written, upgraded or deleted.
import { tiptapToMarkdown } from './migrate.js';

const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const RESYNC_DAYS = 14;

let db = null;
const tx = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);

export const store = {
  async open() {
    const r = indexedDB.open('writer', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    db = await reqP(r);
  },
  all: () => reqP(tx('docs').getAll()),
  get: id => reqP(tx('docs').get(id)),
  put: doc => reqP(tx('docs', 'readwrite').put(doc)),
  del: id => reqP(tx('docs', 'readwrite').delete(id)),
  meta: key => reqP(tx('meta').get(key)),
  setMeta: (key, value) => reqP(tx('meta', 'readwrite').put(value, key)),
};

// Open the old database only if it exists: aborting the upgrade of a brand-new database discards it.
function openOld() {
  return new Promise(res => {
    const r = indexedDB.open('notes-app');
    r.onupgradeneeded = () => { r.transaction.abort(); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
    r.onblocked = () => res(null);
  });
}
async function readOld() {
  const old = await openOld();
  if (!old) return null;
  try {
    if (!old.objectStoreNames.contains('notes')) return null;
    const t = old.transaction(old.objectStoreNames.contains('meta') ? ['notes', 'meta'] : ['notes']);
    const notes = await reqP(t.objectStore('notes').getAll());
    const folders = old.objectStoreNames.contains('meta') ? (await reqP(t.objectStore('meta').get('folders'))) || [] : [];
    return { notes, folders };
  } finally { old.close(); }
}

function fromOld(n, folders, now) {
  const f = folders.find(x => x.id === n.folder);
  return {
    id: n.id, text: tiptapToMarkdown(n.doc, n.text), created: n.created || now, updated: n.updated || now,
    lang: null, folder: f ? f.name : null, deleted: 0,
    source: { id: n.id, updated: n.updated || 0, importedAt: now },
  };
}

// First launch: copy every old note. During the next 14 days, also pick up edits made in a
// still-open notes-app window, but never over a document already edited in the writer.
export async function migrateOldNotes() {
  const result = { added: 0, refreshed: 0 };
  const migratedAt = await store.meta('migratedAt');
  const now = Date.now();
  if (migratedAt && now - migratedAt > RESYNC_DAYS * 86400000) return result;
  const old = await readOld();
  if (!old) { if (!migratedAt) await store.setMeta('migratedAt', now); return result; }
  for (const n of old.notes) {
    if (!n || !n.id || n.deleted) continue;
    try {                                     // one bad note must never stop the others, or the app
      const mine = await store.get(n.id);
      if (!mine) { await store.put(fromOld(n, old.folders, now)); result.added++; continue; }
      const untouched = mine.source && !mine.deleted && mine.updated === mine.source.updated;
      if (untouched && (n.updated || 0) > mine.source.updated) {
        const fresh = fromOld(n, old.folders, now);
        await store.put({ ...mine, text: fresh.text, updated: fresh.updated, folder: fresh.folder, source: fresh.source });
        result.refreshed++;
      }
    } catch (err) { result.failed = (result.failed || 0) + 1; console.warn('Could not migrate note', n.id, err); }
  }
  if (!migratedAt) await store.setMeta('migratedAt', now);
  return result;
}
